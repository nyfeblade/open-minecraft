#!/usr/bin/env node
/**
 * OpenVoxel — Replay Mod & Build Time-Lapse Engine Automated Test Suite
 *
 * Tests:
 *  1. Recorder pose sampling (~15 Hz), block-change capture, delta-RLE & gzip serialization, caps
 *  2. Forward & backward timeline scrubbing restoring exact block IDs & metadata
 *  3. Playback speeds (0.25x..16x), actor interpolation, Freecam / Follow / Orbit camera modes
 *  4. Catmull-Rom cubic camera keyframe interpolation & continuous yaw wraparound
 *  5. Backend /api/replays: MySQL schema, env.STORAGE private upload/get/delete + MySQL fallback
 *  6. Visibility enforcement (public / unlisted + share_token / private), view counting, pagination, sort
 *  7. Deduplicated like toggling (ov_replay_likes), owner-only delete, 25-replay account quota
 *  8. Security: SVG thumbnail rejection, 4.5 MiB payload cap, strict CORS/CSRF, security headers,
 *     prototype-safe JSON, generic 500s, and client UI XSS escaping
 *
 * Usage: node tests/test_replays.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

import * as authFn from '../functions/api/auth.js';
import * as replaysFn from '../functions/api/replays.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');

// =============================================================================
// In-Memory MySQL-Compatible DB Mock (Strictly rejects SQLite-only syntax)
// =============================================================================

function createMockMySqlDB() {
  const tables = new Map();

  function assertMySqlCompatible(sql) {
    if (/\bAUTOINCREMENT\b/i.test(sql)) {
      throw new Error(`Forbidden SQLite syntax AUTOINCREMENT: ${sql}`);
    }
    if (/\bINSERT\s+OR\s+REPLACE\b/i.test(sql)) {
      throw new Error(`Forbidden SQLite syntax INSERT OR REPLACE: ${sql}`);
    }
    if (/\bstrftime\s*\(/i.test(sql)) {
      throw new Error(`Forbidden SQLite syntax strftime: ${sql}`);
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

  function makeWhere(whereSql, params, cursor) {
    if (!whereSql || !whereSql.trim()) return () => true;
    const raw = whereSql.trim();
    const andParts = raw.split(/\s+AND\s+/i);
    const preds = andParts.map((part) => {
      const m = part.trim().match(/^([A-Za-z0-9_.]+)\s*(=|!=|<>|>=|<=|>|<)\s*(.+)$/);
      if (!m) throw new Error(`Unsupported WHERE clause in mock DB: ${part}`);
      const col = m[1].trim();
      const op = m[2];
      const val = parseLiteral(m[3], params, cursor);
      return (row) => {
        const lhs = row[col];
        if (op === '=') return lhs === val;
        if (op === '!=' || op === '<>') return lhs !== val;
        if (op === '>') return Number(lhs) > Number(val);
        if (op === '<') return Number(lhs) < Number(val);
        if (op === '>=') return Number(lhs) >= Number(val);
        if (op === '<=') return Number(lhs) <= Number(val);
        return false;
      };
    });
    return (row) => preds.every((fn) => fn(row));
  }

  function execute(sqlRaw, params) {
    assertMySqlCompatible(sqlRaw);
    const sql = sqlRaw.replace(/\s+/g, ' ').trim();
    const cursor = { idx: 0 };

    // CREATE TABLE IF NOT EXISTS
    const createM = sql.match(/^CREATE TABLE IF NOT EXISTS\s+([A-Za-z0-9_]+)\s*\((.+)\)$/i);
    if (createM) {
      const tName = createM[1];
      if (!tables.has(tName)) {
        const defs = splitTopLevel(createM[2], ',');
        const cols = [];
        let pk = [];
        for (const d of defs) {
          const pkM = d.match(/^PRIMARY KEY\s*\(([^)]+)\)/i);
          if (pkM) {
            pk = pkM[1].split(',').map((s) => s.trim());
            continue;
          }
          if (/^(?:UNIQUE\s+KEY|INDEX|KEY)\b/i.test(d)) continue;
          const colM = d.match(/^([A-Za-z0-9_]+)\s+/);
          if (colM) cols.push(colM[1]);
        }
        tables.set(tName, { cols, pk, rows: [] });
      }
      return { results: [], meta: { changes: 0 } };
    }

    // INSERT INTO
    const insM = sql.match(/^INSERT INTO\s+([A-Za-z0-9_]+)\s*\(([^)]+)\)\s*VALUES\s*\((.+)\)$/i);
    if (insM) {
      const tbl = tables.get(insM[1]);
      if (!tbl) throw new Error(`Missing table ${insM[1]}`);
      const cols = insM[2].split(',').map((s) => s.trim());
      const vals = splitTopLevel(insM[3], ',').map((tok) => parseLiteral(tok, params, cursor));
      const row = {};
      for (const c of tbl.cols) row[c] = null;
      for (let i = 0; i < cols.length; i++) row[cols[i]] = vals[i];
      if (tbl.pk.length > 0) {
        const dup = tbl.rows.find((r) => tbl.pk.every((k) => r[k] === row[k]));
        if (dup) throw new Error(`Duplicate PRIMARY KEY in ${insM[1]}`);
      }
      tbl.rows.push(row);
      return { results: [], meta: { changes: 1 } };
    }

    // UPDATE
    const updM = sql.match(/^UPDATE\s+([A-Za-z0-9_]+)\s+SET\s+(.+?)(?:\s+WHERE\s+(.+))?$/i);
    if (updM) {
      const tbl = tables.get(updM[1]);
      if (!tbl) throw new Error(`Missing table ${updM[1]}`);
      const setParts = splitTopLevel(updM[2], ',');
      const assignments = setParts.map((sp) => {
        const eq = sp.indexOf('=');
        const col = sp.slice(0, eq).trim();
        const rhs = sp.slice(eq + 1).trim();
        const val = parseLiteral(rhs, params, cursor);
        return { col, val };
      });
      const pred = makeWhere(updM[3] || '', params, cursor);
      let changes = 0;
      for (const r of tbl.rows) {
        if (pred(r)) {
          for (const a of assignments) r[a.col] = a.val;
          changes++;
        }
      }
      return { results: [], meta: { changes } };
    }

    // DELETE
    const delM = sql.match(/^DELETE FROM\s+([A-Za-z0-9_]+)(?:\s+WHERE\s+(.+))?$/i);
    if (delM) {
      const tbl = tables.get(delM[1]);
      if (!tbl) throw new Error(`Missing table ${delM[1]}`);
      const pred = makeWhere(delM[2] || '', params, cursor);
      const before = tbl.rows.length;
      tbl.rows = tbl.rows.filter((r) => !pred(r));
      return { results: [], meta: { changes: before - tbl.rows.length } };
    }

    // SELECT
    const selM = sql.match(/^SELECT\s+(.+?)\s+FROM\s+([A-Za-z0-9_]+)(?:\s+WHERE\s+(.+?))?(?:\s+ORDER BY\s+(.+?))?(?:\s+LIMIT\s+(\d+))?$/i);
    if (selM) {
      const tbl = tables.get(selM[2]);
      if (!tbl) throw new Error(`Missing table ${selM[2]}`);
      const selectCols = selM[1].trim();
      const pred = makeWhere(selM[3] || '', params, cursor);
      let matched = tbl.rows.filter(pred);

      if (selM[4]) {
        const orderSpecs = selM[4].split(',').map((part) => {
          const p = part.trim().split(/\s+/);
          return { col: p[0], dir: (p[1] || 'ASC').toUpperCase() };
        });
        matched = matched.slice().sort((a, b) => {
          for (const os of orderSpecs) {
            const av = a[os.col];
            const bv = b[os.col];
            if (av === bv) continue;
            const cmp = av < bv ? -1 : 1;
            return os.dir === 'DESC' ? -cmp : cmp;
          }
          return 0;
        });
      }

      if (selM[5]) {
        matched = matched.slice(0, Number(selM[5]));
      }

      if (/^COUNT\(\*\)(?:\s+AS\s+([A-Za-z0-9_]+))?$/i.test(selectCols)) {
        const aliasM = selectCols.match(/AS\s+([A-Za-z0-9_]+)/i);
        const key = aliasM ? aliasM[1] : 'COUNT(*)';
        return { results: [{ [key]: matched.length }] };
      }

      const colList = selectCols === '*'
        ? tbl.cols
        : selectCols.split(',').map((c) => c.trim());

      const projected = matched.map((r) => {
        const obj = {};
        for (const c of colList) obj[c] = r[c];
        return obj;
      });
      return { results: projected };
    }

    throw new Error(`Unsupported SQL in mock DB: ${sql}`);
  }

  return {
    tables,
    prepare(sql) {
      let bound = [];
      const stmt = {
        bind(...args) {
          bound = args;
          return stmt;
        },
        async first() {
          const res = execute(sql, bound);
          return res.results[0] || null;
        },
        async all() {
          return execute(sql, bound);
        },
        async run() {
          return execute(sql, bound);
        }
      };
      return stmt;
    }
  };
}

// =============================================================================
// Mock Spacefast env.STORAGE (matches documented upload / get / delete API)
// =============================================================================

function createMockStorage() {
  const objects = new Map();
  let seq = 1;
  const calls = { upload: 0, get: 0, delete: 0, lastUploadOpts: null };

  return {
    objects,
    calls,
    async upload(blob, options = {}) {
      calls.upload++;
      calls.lastUploadOpts = options;
      const text = typeof blob.text === 'function' ? await blob.text() : String(blob);
      const id = (seq++).toString(16).padStart(32, '0');
      objects.set(id, {
        text,
        contentType: blob.type || 'application/octet-stream',
        public: Boolean(options && options.public)
      });
      return {
        id,
        public: Boolean(options && options.public),
        contentType: blob.type || 'application/octet-stream',
        size: Buffer.byteLength(text, 'utf8'),
        url: `/storage/${id}`
      };
    },
    async get(id) {
      calls.get++;
      const entry = objects.get(id);
      if (!entry) return null;
      return new Response(entry.text, {
        status: 200,
        headers: { 'Content-Type': entry.contentType }
      });
    },
    async delete(id) {
      calls.delete++;
      objects.delete(id);
    }
  };
}

// =============================================================================
// Helper: Load src/replays.js in an isolated VM sandbox
// =============================================================================

function loadReplaysClient(opts = {}) {
  const lsMap = new Map();
  const mockLocalStorage = {
    getItem(k) { return lsMap.has(k) ? lsMap.get(k) : null; },
    setItem(k, v) { lsMap.set(k, String(v)); },
    removeItem(k) { lsMap.delete(k); },
    clear() { lsMap.clear(); }
  };

  const sandbox = {
    window: null,
    globalThis: null,
    MC: {},
    console,
    Math,
    Date,
    JSON,
    Object,
    Array,
    Set,
    Map,
    Promise,
    Number,
    String,
    Boolean,
    RegExp,
    Error,
    RangeError,
    Uint8Array,
    ArrayBuffer,
    TextEncoder,
    TextDecoder,
    URLSearchParams,
    localStorage: mockLocalStorage,
    setTimeout,
    clearTimeout,
    Blob: opts.disableGzip ? undefined : Blob,
    Response: opts.disableGzip ? undefined : Response,
    CompressionStream: opts.disableGzip ? undefined : (typeof CompressionStream !== 'undefined' ? CompressionStream : undefined),
    DecompressionStream: opts.disableGzip ? undefined : (typeof DecompressionStream !== 'undefined' ? DecompressionStream : undefined)
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  const code = fs.readFileSync(path.join(SRC, 'replays.js'), 'utf8');
  vm.runInNewContext(code, sandbox, { filename: 'src/replays.js' });
  return { MC: sandbox.MC, Replays: sandbox.MC.Replays, localStorage: mockLocalStorage };
}

function createMockWorld() {
  const blocks = new Map();
  const metas = new Map();
  return {
    seed: 133742,
    worldMode: 'superflat',
    dimension: 'overworld',
    blocks,
    metas,
    getBlock(x, y, z) {
      return blocks.get(`${Math.floor(x)},${Math.floor(y)},${Math.floor(z)}`) || 0;
    },
    getMeta(x, y, z) {
      return metas.get(`${Math.floor(x)},${Math.floor(y)},${Math.floor(z)}`) || 0;
    },
    setBlock(x, y, z, id, metaOrOpts) {
      const k = `${Math.floor(x)},${Math.floor(y)},${Math.floor(z)}`;
      const nextId = id & 255;
      const nextMeta = typeof metaOrOpts === 'number'
        ? (metaOrOpts & 255)
        : (metaOrOpts && typeof metaOrOpts === 'object' && typeof metaOrOpts.meta === 'number' ? (metaOrOpts.meta & 255) : 0);
      const oldId = blocks.get(k) || 0;
      const oldMeta = metas.get(k) || 0;
      if (oldId === nextId && oldMeta === nextMeta) return false;
      blocks.set(k, nextId);
      metas.set(k, nextMeta);
      return true;
    }
  };
}

function makeRequest(url, { method = 'GET', headers = {}, body = undefined } = {}) {
  const init = { method, headers: { ...headers } };
  if (body !== undefined) {
    if (typeof body === 'string') {
      init.body = body;
    } else {
      init.headers['Content-Type'] = init.headers['Content-Type'] || 'application/json';
      init.body = JSON.stringify(body);
    }
  }
  return new Request(url, init);
}

async function registerUser(db, username, password) {
  const req = makeRequest('https://openvoxel.space.fast/api/auth', {
    method: 'POST',
    headers: { Origin: 'https://openvoxel.space.fast' },
    body: { action: 'register', username, password }
  });
  const res = await authFn.POST(req, { env: { DB: db } });
  const data = await res.json();
  assert.equal(res.status, 201, `Register ${username} failed: ${JSON.stringify(data)}`);
  return { user: data.user, token: data.token };
}

// =============================================================================
// Test Runner
// =============================================================================

let passed = 0;
let failed = 0;

async function runTest(name, fn) {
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

console.log('OpenVoxel Replay Mod & Build Time-Lapse Engine Tests\n');

// -----------------------------------------------------------------------------
// 1. Recorder: pose sampling, block-change capture, delta-RLE & gzip roundtrip
// -----------------------------------------------------------------------------
await runTest('Recorder captures poses (~15 Hz), block edits (no duplicates), env, and round-trips delta-RLE + gzip', async () => {
  const { Replays } = loadReplaysClient();
  const world = createMockWorld();
  const player = {
    x: 10.5, y: 65, z: -4.25, yaw: 0.4, pitch: -0.1,
    heldItemId: 4, swingProgress: 0, sneaking: false, sprinting: false, flying: false,
    skin: 'knight', gameMode: 'creative'
  };
  const game = {
    world, player, dayTime: 0.2, dayCount: 1, weather: 'clear',
    settings: { playerSkin: 'knight', fovDeg: 75 },
    keys: {}
  };

  assert.equal(Replays.startRecording(game, { silent: true }), true);
  assert.equal(Replays.isRecording(), true);

  // Move player across 1.0 second (20 ticks of 50ms -> ~15 pose samples)
  for (let i = 1; i <= 20; i++) {
    player.x += 0.25;
    player.yaw += 0.05;
    player.swingProgress = (i % 4 === 0) ? 0.8 : 0;
    player.sneaking = i >= 10;
    Replays.tick(game, 0.05);
    if (i === 5) {
      // Edit via world.setBlock (auto-hooked) AND verify calling recordBlockChange with same edit does not double-record
      world.setBlock(12, 65, -4, 4, 0);
      Replays.recordBlockChange(12, 65, -4, 0, 4, 0, 0);
    }
    if (i === 12) {
      // Direct recordBlockChange with metadata
      Replays.recordBlockChange(13, 65, -4, 0, 55, 0, 3);
      game.weather = 'rain';
    }
  }

  const replay = Replays.stopRecording({ silent: true });
  assert.equal(Replays.isRecording(), false);
  assert.equal(replay.header.worldSeed, 133742);
  assert.equal(replay.header.worldMode, 'superflat');
  assert.equal(replay.header.skin, 'knight');
  assert.ok(replay.durationMs >= 950 && replay.durationMs <= 1050, `Expected ~1000ms, got ${replay.durationMs}`);
  assert.ok(replay.poses.length >= 10 && replay.poses.length <= 20, `Expected ~15 Hz pose samples, got ${replay.poses.length}`);
  assert.equal(replay.blocks.length, 2, 'Must capture exactly 2 deduplicated block edits');
  assert.equal(replay.blocks[0].prevId, 0);
  assert.equal(replay.blocks[0].nextId, 4);
  assert.equal(replay.blocks[1].nextId, 55);
  assert.equal(replay.blocks[1].nextMeta, 3);
  assert.ok(replay.envEvents.some((e) => e.weather === 'rain'), 'Weather transition recorded');

  // Compact RLE/delta round-trip
  const packed = Replays.serializeReplay(replay);
  assert.equal(packed.encoding, 'rle-json');
  const unpacked = Replays.deserializeReplay(packed.data);
  assert.equal(unpacked.header.worldSeed, 133742);
  assert.equal(unpacked.blocks.length, 2);
  assert.equal(unpacked.blocks[1].x, 13);
  assert.equal(unpacked.blocks[1].nextMeta, 3);
  assert.equal(unpacked.poses.length, replay.poses.length);

  // Gzip CompressionStream round-trip
  const compressed = await Replays.compressReplayAsync(replay, { gzip: true });
  assert.ok(compressed.encoding === 'gzip-b64' || compressed.encoding === 'rle-json');
  const decompressed = await Replays.decompressReplayAsync(compressed.data, compressed.encoding);
  assert.equal(decompressed.blocks.length, 2);
  assert.equal(decompressed.header.worldSeed, 133742);

  // Clean fallback when CompressionStream is absent
  const { Replays: NoGzipReplays } = loadReplaysClient({ disableGzip: true });
  const fallbackEncoded = await NoGzipReplays.compressReplayAsync(replay, { gzip: true });
  assert.equal(fallbackEncoded.encoding, 'rle-json');
  const fallbackDecoded = await NoGzipReplays.decompressReplayAsync(fallbackEncoded.data, fallbackEncoded.encoding);
  assert.equal(fallbackDecoded.blocks.length, 2);
});

// -----------------------------------------------------------------------------
// 2. Forward & backward timeline scrubbing restores exact block states
// -----------------------------------------------------------------------------
await runTest('Forward & backward scrubbing restores exact voxel states across overlapping edits & metadata', async () => {
  const { Replays } = loadReplaysClient();
  const world = createMockWorld();
  // Pre-existing terrain block at (5, 64, 5) = GRASS (1)
  world.setBlock(5, 64, 5, 1, 0);

  const replay = {
    version: 1,
    header: {
      worldSeed: 99,
      worldMode: 'default',
      dayTime: 0.1,
      weather: 'clear',
      anchor: { x: 5, y: 66, z: 5, yaw: 0, pitch: 0 },
      playerName: 'Architect',
      skin: 'alex'
    },
    durationMs: 4000,
    poses: [
      { t: 0, x: 5, y: 66, z: 5, yaw: 0, pitch: 0, heldItem: 4, swing: 0, sneak: false, sprint: false, fly: false, skin: 'alex' },
      { t: 4000, x: 9, y: 66, z: 5, yaw: 1.5, pitch: -0.2, heldItem: 17, swing: 0.5, sneak: false, sprint: true, fly: false, skin: 'alex' }
    ],
    blocks: [
      // t=500: break GRASS(1) -> AIR(0) at (5,64,5)
      { t: 500, x: 5, y: 64, z: 5, prevId: 1, nextId: 0, prevMeta: 0, nextMeta: 0 },
      // t=1000: place COBBLESTONE(4) at (5,64,5)
      { t: 1000, x: 5, y: 64, z: 5, prevId: 0, nextId: 4, prevMeta: 0, nextMeta: 0 },
      // t=1500: place OAK_STAIRS(55, meta=2) at (6,64,5)
      { t: 1500, x: 6, y: 64, z: 5, prevId: 0, nextId: 55, prevMeta: 0, nextMeta: 2 },
      // t=2500: replace COBBLESTONE(4) -> OAK_LOG(17) at (5,64,5)
      { t: 2500, x: 5, y: 64, z: 5, prevId: 4, nextId: 17, prevMeta: 0, nextMeta: 0 },
      // t=3500: rotate OAK_STAIRS meta 2 -> 6 at (6,64,5)
      { t: 3500, x: 6, y: 64, z: 5, prevId: 55, nextId: 55, prevMeta: 2, nextMeta: 6 }
    ],
    envEvents: [
      { t: 2000, dayTime: 0.65, weather: 'rain' }
    ],
    keyframes: []
  };

  const game = { world, dayTime: 0.1, weather: 'clear', keys: {}, settings: { fovDeg: 75 } };
  await Replays.startPlayback(game, replay, { startPaused: true, silent: true });

  // t=0: original terrain
  assert.equal(world.getBlock(5, 64, 5), 1);
  assert.equal(world.getBlock(6, 64, 5), 0);

  // Forward to t=1200 -> (5,64,5)=4, (6,64,5)=0
  Replays.seek(1200);
  assert.equal(world.getBlock(5, 64, 5), 4);
  assert.equal(world.getBlock(6, 64, 5), 0);
  assert.equal(game.weather, 'clear');

  // Forward to end t=4000 -> (5,64,5)=17, (6,64,5)=55 meta 6, weather=rain
  Replays.seek(4000);
  assert.equal(world.getBlock(5, 64, 5), 17);
  assert.equal(world.getBlock(6, 64, 5), 55);
  assert.equal(world.getMeta(6, 64, 5), 6);
  assert.equal(game.weather, 'rain');

  // Backward to t=2000 -> (5,64,5)=4, (6,64,5)=55 meta 2
  Replays.seek(2000);
  assert.equal(world.getBlock(5, 64, 5), 4);
  assert.equal(world.getBlock(6, 64, 5), 55);
  assert.equal(world.getMeta(6, 64, 5), 2);

  // Backward to t=700 -> (5,64,5)=0 (broken grass), (6,64,5)=0
  Replays.seek(700);
  assert.equal(world.getBlock(5, 64, 5), 0);
  assert.equal(world.getBlock(6, 64, 5), 0);
  assert.equal(game.weather, 'clear');

  // Backward to t=0 -> exact initial GRASS(1) restored!
  Replays.seek(0);
  assert.equal(world.getBlock(5, 64, 5), 1);
  assert.equal(world.getBlock(6, 64, 5), 0);

  // Forward playback at 8x speed advances 1000ms in 0.125s real dt
  Replays.setSpeed(8);
  Replays.setPaused(false);
  const override = Replays.tick(game, 0.125);
  assert.ok(override && override.active);
  assert.equal(Math.round(override.playTimeMs), 1000);
  assert.equal(world.getBlock(5, 64, 5), 4);
  assert.ok(override.actor && Math.abs(override.actor.x - 6.0) < 0.05);

  // Freecam WASD + Space flies independent of recorded actor
  Replays.setCameraMode('freecam');
  const camBefore = Replays.getCameraState();
  game.keys = { KeyW: true, Space: true };
  Replays.tick(game, 0.1);
  const camAfter = Replays.getCameraState();
  assert.ok(camAfter.y > camBefore.y + 0.5, 'Space moves freecam upward');
  assert.ok(Math.hypot(camAfter.x - camBefore.x, camAfter.z - camBefore.z) > 0.5, 'W moves freecam horizontally');

  // Follow & Orbit camera modes work cleanly
  Replays.setCameraMode('follow');
  const followOverride = Replays.tick(game, 0.05);
  assert.equal(followOverride.replayCameraMode, 'follow');
  Replays.setCameraMode('orbit');
  const orbitOverride = Replays.tick(game, 0.05);
  assert.equal(orbitOverride.replayCameraMode, 'orbit');

  // Exiting playback restores world back to t=0 state
  Replays.stopPlayback({ silent: true });
  assert.equal(Replays.isPlaying(), false);
  assert.equal(world.getBlock(5, 64, 5), 1);
});

// -----------------------------------------------------------------------------
// 3. Catmull-Rom camera keyframe interpolation & yaw wraparound
// -----------------------------------------------------------------------------
await runTest('Catmull-Rom camera keyframe spline passes through knots smoothly & unwraps yaw across ±PI', async () => {
  const { Replays } = loadReplaysClient();

  assert.equal(Replays.interpolateKeyframes([], 500), null);

  // Curved path with yaw crossing the +PI / -PI seam (3.0 -> -3.0 rad, delta = +0.283 rad!)
  const kfs = [
    { t: 0, x: 0, y: 70, z: 0, yaw: 2.9, pitch: -0.1, fov: 70 },
    { t: 1000, x: 10, y: 74, z: 0, yaw: 3.05, pitch: -0.2, fov: 75 },
    { t: 2000, x: 20, y: 74, z: 10, yaw: -3.05, pitch: -0.3, fov: 85 },
    { t: 3000, x: 30, y: 70, z: 20, yaw: -2.85, pitch: -0.15, fov: 75 }
  ];

  // Exact knot hit
  const at1000 = Replays.interpolateKeyframes(kfs, 1000);
  assert.ok(Math.abs(at1000.x - 10) < 1e-6);
  assert.ok(Math.abs(at1000.y - 74) < 1e-6);
  assert.ok(Math.abs(at1000.z - 0) < 1e-6);

  // Midpoint t=1500 between k1(10,74,0) and k2(20,74,10)
  const mid = Replays.interpolateKeyframes(kfs, 1500);
  assert.ok(Math.abs(mid.x - 15) < 0.01, `Expected smooth x ~ 15, got ${mid.x}`);
  // Catmull-Rom bows slightly above 74 due to k0.y=70, k1.y=74, k2.y=74, k3.y=70 -> y = 74.5!
  assert.ok(mid.y > 74.1 && mid.y < 75.0, `Expected Catmull-Rom cubic arch y ~ 74.5, got ${mid.y}`);
  // Yaw at midpoint across +3.05 to -3.05 must stay near ±PI (never jump through 0!)
  const distFromPi = Math.min(Math.abs(mid.yaw - Math.PI), Math.abs(mid.yaw + Math.PI));
  assert.ok(distFromPi < 0.15, `Expected continuous yaw near ±PI, got ${mid.yaw}`);

  // Clamping outside range
  const before = Replays.interpolateKeyframes(kfs, -100);
  assert.equal(before.x, 0);
  const after = Replays.interpolateKeyframes(kfs, 5000);
  assert.equal(after.x, 30);

  // Active playback with keyframes overrides camera smoothly
  const world = createMockWorld();
  const game = { world, dayTime: 0.2, weather: 'clear', keys: {}, settings: { fovDeg: 75 } };
  await Replays.startPlayback(game, {
    version: 1,
    header: { worldSeed: 1, worldMode: 'default', anchor: { x: 0, y: 70, z: 0, yaw: 0, pitch: 0 } },
    durationMs: 3000,
    poses: [],
    blocks: [],
    envEvents: [],
    keyframes: []
  }, { startPaused: true, silent: true });

  for (const kf of kfs) Replays.addKeyframe(kf);
  assert.equal(Replays.getKeyframes().length, 4);
  Replays.seek(1500);
  const cam = Replays.getCameraState();
  assert.equal(cam.useKeyframes, true);
  assert.ok(Math.abs(cam.x - mid.x) < 1e-4);
  assert.ok(Math.abs(cam.y - mid.y) < 1e-4);
  Replays.clearKeyframes();
  assert.equal(Replays.getKeyframes().length, 0);
  Replays.stopPlayback({ silent: true });
});

// -----------------------------------------------------------------------------
// 4. .ovreplay JSON export/import + prototype-pollution safety
// -----------------------------------------------------------------------------
await runTest('.ovreplay export/import preserves replay data and strips prototype-pollution keys', async () => {
  const { Replays } = loadReplaysClient();
  const sample = {
    version: 1,
    header: { worldSeed: 4242, worldMode: 'skyblock', anchor: { x: 0, y: 65, z: 0, yaw: 0, pitch: 0 }, playerName: 'Builder' },
    durationMs: 1200,
    poses: [{ t: 0, x: 0, y: 65, z: 0, yaw: 0, pitch: 0, heldItem: 1, swing: 0, sneak: false, sprint: false, fly: false, skin: 'steve' }],
    blocks: [{ t: 400, x: 1, y: 65, z: 1, prevId: 0, nextId: 4, prevMeta: 0, nextMeta: 0 }],
    envEvents: [],
    keyframes: [{ t: 0, x: 5, y: 70, z: 5, yaw: 0.5, pitch: -0.2, fov: 75 }]
  };
  const jsonStr = Replays.exportReplayJSON(sample, { title: 'Sky Island Tower', description: 'Built in 1.2s' });
  const poisoned = jsonStr.replace('{', '{"__proto__":{"ovPolluted":true},');
  const imported = Replays.importReplayJSON(poisoned);
  assert.equal(({}).ovPolluted, undefined, 'Object.prototype must never be polluted');
  assert.equal(imported.title, 'Sky Island Tower');
  assert.equal(imported.replay.header.worldSeed, 4242);
  assert.equal(imported.replay.blocks.length, 1);
  assert.equal(imported.replay.keyframes.length, 1);
});

// -----------------------------------------------------------------------------
// 5. Backend API: env.STORAGE upload/get/delete + MySQL fallback
// -----------------------------------------------------------------------------
await runTest('Backend /api/replays uses env.STORAGE (private) when present and falls back to MySQL payload_blob', async () => {
  const db = createMockMySqlDB();
  const storage = createMockStorage();
  const alice = await registerUser(db, 'AliceBuilder', 'Passw0rd123!');
  const pngThumb = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const payloadObj = { __ovReplay: 1, h: { seed: 777, mode: 'default' }, dur: 2500, sk: ['steve'], p: [], b: [[100, 1, 64, 2, 0, 4]], e: [], k: [] };

  // 5a. Publish WITH env.STORAGE
  const pubRes = await replaysFn.POST(makeRequest('https://openvoxel.space.fast/api/replays', {
    method: 'POST',
    headers: { Origin: 'https://openvoxel.space.fast', Authorization: `Bearer ${alice.token}` },
    body: {
      title: 'Castle Gatehouse',
      description: 'Stone brick gatehouse time-lapse',
      worldSeed: 777,
      worldMode: 'default',
      durationMs: 2500,
      eventCount: 1,
      visibility: 'public',
      thumbData: pngThumb,
      payloadEncoding: 'rle-json',
      payload: JSON.stringify(payloadObj)
    }
  }), { env: { DB: db, STORAGE: storage } });

  assert.equal(pubRes.status, 201);
  const pubData = await pubRes.json();
  assert.equal(pubData.ok, true);
  assert.equal(pubData.replay.storageBackend, 'storage');
  assert.equal(storage.calls.upload, 1);
  assert.equal(storage.calls.lastUploadOpts.public, false, 'Storage object must be private');

  // Verify MySQL row has storage_id set and payload_blob empty
  const dbRow = db.tables.get('ov_replays').rows.find((r) => r.id === pubData.replay.id);
  assert.ok(dbRow.storage_id.length === 32);
  assert.equal(dbRow.payload_blob, '');

  // Fetch by id -> loads from env.STORAGE and increments views
  const getRes = await replaysFn.GET(
    makeRequest(`https://openvoxel.space.fast/api/replays?id=${pubData.replay.id}`),
    { env: { DB: db, STORAGE: storage } }
  );
  assert.equal(getRes.status, 200);
  const getData = await getRes.json();
  assert.equal(getData.replay.storageBackend, 'storage');
  assert.equal(getData.replay.views, 1);
  assert.deepEqual(getData.replay.payload.b, [[100, 1, 64, 2, 0, 4]]);
  assert.equal(getData.replay.shareToken, undefined, 'Non-owner GET must not leak shareToken');

  // 5b. Publish WITHOUT env.STORAGE -> MySQL payload_blob fallback
  const fallbackRes = await replaysFn.POST(makeRequest('https://openvoxel.space.fast/api/replays', {
    method: 'POST',
    headers: { Origin: 'https://openvoxel.space.fast', Authorization: `Bearer ${alice.token}` },
    body: {
      title: 'MySQL Fallback Build',
      description: 'Stored directly in payload_blob',
      worldSeed: 888,
      worldMode: 'superflat',
      durationMs: 1200,
      eventCount: 5,
      visibility: 'public',
      payloadEncoding: 'rle-json',
      payload: JSON.stringify(payloadObj)
    }
  }), { env: { DB: db } });

  assert.equal(fallbackRes.status, 201);
  const fbData = await fallbackRes.json();
  assert.equal(fbData.replay.storageBackend, 'mysql');
  const fbDbRow = db.tables.get('ov_replays').rows.find((r) => r.id === fbData.replay.id);
  assert.equal(fbDbRow.storage_id, '');
  assert.ok(fbDbRow.payload_blob.length > 20);

  // Browse listing excludes heavy payload_blob
  const listRes = await replaysFn.GET(
    makeRequest('https://openvoxel.space.fast/api/replays?sort=newest&limit=10'),
    { env: { DB: db } }
  );
  const listData = await listRes.json();
  assert.equal(listRes.status, 200);
  assert.equal(listData.replays.length, 2);
  for (const item of listData.replays) {
    assert.equal(item.payload, undefined, 'Browse list must omit heavy payload');
    assert.equal(item.payload_blob, undefined, 'Browse list must omit payload_blob');
  }

  // Owner DELETE cleans up env.STORAGE object
  const delRes = await replaysFn.DELETE(
    makeRequest(`https://openvoxel.space.fast/api/replays?id=${pubData.replay.id}`, {
      method: 'DELETE',
      headers: { Origin: 'https://openvoxel.space.fast', Authorization: `Bearer ${alice.token}` }
    }),
    { env: { DB: db, STORAGE: storage } }
  );
  assert.equal(delRes.status, 200);
  const delData = await delRes.json();
  assert.equal(delData.deleted, true);
  assert.equal(delData.storageDeleted, true);
  assert.equal(storage.objects.size, 0, 'Storage object must be deleted on replay delete');
});

// -----------------------------------------------------------------------------
// 6. Visibility enforcement (public / unlisted + share_token / private) & Likes
// -----------------------------------------------------------------------------
await runTest('Visibility enforcement (public/unlisted/private), share tokens, deduplicated likes, and owner-only delete', async () => {
  const db = createMockMySqlDB();
  const alice = await registerUser(db, 'AliceVis', 'Passw0rd123!');
  const bob = await registerUser(db, 'BobViewer', 'Passw0rd456!');
  const stream = JSON.stringify({ __ovReplay: 1, h: { seed: 1 }, dur: 500, sk: ['steve'], p: [], b: [], e: [], k: [] });

  async function publishAs(user, title, visibility) {
    const r = await replaysFn.POST(makeRequest('https://openvoxel.space.fast/api/replays', {
      method: 'POST',
      headers: { Origin: 'https://openvoxel.space.fast', Authorization: `Bearer ${user.token}` },
      body: { title, durationMs: 500, eventCount: 1, visibility, payload: stream }
    }), { env: { DB: db } });
    assert.equal(r.status, 201);
    return (await r.json()).replay;
  }

  const pubRep = await publishAs(alice, 'Public Plaza', 'public');
  const unlRep = await publishAs(alice, 'Unlisted Secret Build', 'unlisted');
  const prvRep = await publishAs(alice, 'Private Draft', 'private');

  // Public browse only shows public replay; owner's myReplays shows all 3 with shareTokens
  const bobList = await (await replaysFn.GET(
    makeRequest('https://openvoxel.space.fast/api/replays', { headers: { Authorization: `Bearer ${bob.token}` } }),
    { env: { DB: db } }
  )).json();
  assert.equal(bobList.replays.length, 1);
  assert.equal(bobList.replays[0].id, pubRep.id);
  assert.equal(bobList.replays[0].shareToken, undefined);

  const aliceList = await (await replaysFn.GET(
    makeRequest('https://openvoxel.space.fast/api/replays', { headers: { Authorization: `Bearer ${alice.token}` } }),
    { env: { DB: db } }
  )).json();
  assert.equal(aliceList.myReplays.length, 3);
  assert.ok(aliceList.myReplays.find((r) => r.id === unlRep.id).shareToken === unlRep.shareToken);

  // Unlisted: no token -> 403; wrong token -> 403; valid token -> 200; owner without token -> 200
  const unlNoTok = await replaysFn.GET(
    makeRequest(`https://openvoxel.space.fast/api/replays?id=${unlRep.id}`),
    { env: { DB: db } }
  );
  assert.equal(unlNoTok.status, 403);

  const unlBadTok = await replaysFn.GET(
    makeRequest(`https://openvoxel.space.fast/api/replays?id=${unlRep.id}&token=wrongtoken123456`),
    { env: { DB: db } }
  );
  assert.equal(unlBadTok.status, 403);

  const unlGoodTok = await replaysFn.GET(
    makeRequest(`https://openvoxel.space.fast/api/replays?id=${unlRep.id}&token=${unlRep.shareToken}`),
    { env: { DB: db } }
  );
  assert.equal(unlGoodTok.status, 200);

  const unlOwner = await replaysFn.GET(
    makeRequest(`https://openvoxel.space.fast/api/replays?id=${unlRep.id}`, {
      headers: { Authorization: `Bearer ${alice.token}` }
    }),
    { env: { DB: db } }
  );
  assert.equal(unlOwner.status, 200);

  // Private: non-owner even WITH shareToken -> 403; owner -> 200
  const prvBob = await replaysFn.GET(
    makeRequest(`https://openvoxel.space.fast/api/replays?id=${prvRep.id}&token=${prvRep.shareToken}`, {
      headers: { Authorization: `Bearer ${bob.token}` }
    }),
    { env: { DB: db } }
  );
  assert.equal(prvBob.status, 403);

  const prvOwner = await replaysFn.GET(
    makeRequest(`https://openvoxel.space.fast/api/replays?id=${prvRep.id}`, {
      headers: { Authorization: `Bearer ${alice.token}` }
    }),
    { env: { DB: db } }
  );
  assert.equal(prvOwner.status, 200);

  // Deduplicated like toggle (auth required)
  const guestLike = await replaysFn.POST(makeRequest('https://openvoxel.space.fast/api/replays', {
    method: 'POST',
    headers: { Origin: 'https://openvoxel.space.fast' },
    body: { action: 'like', id: pubRep.id }
  }), { env: { DB: db } });
  assert.equal(guestLike.status, 401);

  const bobLike1 = await (await replaysFn.POST(makeRequest('https://openvoxel.space.fast/api/replays', {
    method: 'POST',
    headers: { Origin: 'https://openvoxel.space.fast', Authorization: `Bearer ${bob.token}` },
    body: { action: 'like', id: pubRep.id }
  }), { env: { DB: db } })).json();
  assert.equal(bobLike1.liked, true);
  assert.equal(bobLike1.likes, 1);

  const aliceLike1 = await (await replaysFn.POST(makeRequest('https://openvoxel.space.fast/api/replays', {
    method: 'POST',
    headers: { Origin: 'https://openvoxel.space.fast', Authorization: `Bearer ${alice.token}` },
    body: { action: 'like', id: pubRep.id }
  }), { env: { DB: db } })).json();
  assert.equal(aliceLike1.liked, true);
  assert.equal(aliceLike1.likes, 2);

  // Bob likes again -> toggles OFF cleanly (deduplicated!)
  const bobUnlike = await (await replaysFn.POST(makeRequest('https://openvoxel.space.fast/api/replays', {
    method: 'POST',
    headers: { Origin: 'https://openvoxel.space.fast', Authorization: `Bearer ${bob.token}` },
    body: { action: 'like', id: pubRep.id }
  }), { env: { DB: db } })).json();
  assert.equal(bobUnlike.liked, false);
  assert.equal(bobUnlike.likes, 1);

  // Non-owner cannot delete Alice's replay -> 403
  const bobDel = await replaysFn.DELETE(
    makeRequest(`https://openvoxel.space.fast/api/replays?id=${pubRep.id}`, {
      method: 'DELETE',
      headers: { Origin: 'https://openvoxel.space.fast', Authorization: `Bearer ${bob.token}` }
    }),
    { env: { DB: db } }
  );
  assert.equal(bobDel.status, 403);
});

// -----------------------------------------------------------------------------
// 7. Security controls: SVG rejection, 4.5 MiB cap, 25 quota, CORS/CSRF, 500s
// -----------------------------------------------------------------------------
await runTest('Security: SVG thumbnail rejection, 4.5 MiB payload cap, 25-replay quota, strict CORS/CSRF & generic 500s', async () => {
  const db = createMockMySqlDB();
  const alice = await registerUser(db, 'AliceSec', 'Passw0rd123!');
  const validStream = JSON.stringify({ __ovReplay: 1, h: { seed: 1 }, dur: 100, sk: ['steve'], p: [], b: [], e: [], k: [] });

  // SVG thumbnail MUST be rejected
  const svgRes = await replaysFn.POST(makeRequest('https://openvoxel.space.fast/api/replays', {
    method: 'POST',
    headers: { Origin: 'https://openvoxel.space.fast', Authorization: `Bearer ${alice.token}` },
    body: {
      title: 'SVG Attack',
      durationMs: 100,
      thumbData: 'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+',
      payload: validStream
    }
  }), { env: { DB: db } });
  assert.equal(svgRes.status, 400, 'SVG data URI thumbnail must be rejected with 400');

  // Strict 4.5 MiB payload cap -> 413
  const oversized = 'A'.repeat(Math.floor(4.6 * 1024 * 1024));
  const bigRes = await replaysFn.POST(makeRequest('https://openvoxel.space.fast/api/replays', {
    method: 'POST',
    headers: { Origin: 'https://openvoxel.space.fast', Authorization: `Bearer ${alice.token}` },
    body: {
      title: 'Oversized Replay',
      durationMs: 100,
      payloadEncoding: 'gzip-b64',
      payload: oversized
    }
  }), { env: { DB: db } });
  assert.equal(bigRes.status, 413, 'Payload > 4.5 MiB must be rejected with 413');

  // Strict CORS: allowed origin reflected, evil origin omitted + security headers present
  const optGood = await replaysFn.OPTIONS(makeRequest('https://openvoxel.space.fast/api/replays', {
    method: 'OPTIONS',
    headers: { Origin: 'https://openvoxel.space.fast' }
  }));
  assert.equal(optGood.headers.get('Access-Control-Allow-Origin'), 'https://openvoxel.space.fast');
  assert.equal(optGood.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(optGood.headers.get('X-Frame-Options'), 'DENY');
  assert.equal(optGood.headers.get('Referrer-Policy'), 'strict-origin-when-cross-origin');

  const optEvil = await replaysFn.OPTIONS(makeRequest('https://openvoxel.space.fast/api/replays', {
    method: 'OPTIONS',
    headers: { Origin: 'https://evil.attacker.test' }
  }));
  assert.equal(optEvil.headers.get('Access-Control-Allow-Origin'), null, 'Disallowed origin must NOT be reflected');

  // CSRF Origin & Sec-Fetch-Site rejection on mutations
  const csrfOrigin = await replaysFn.POST(makeRequest('https://openvoxel.space.fast/api/replays', {
    method: 'POST',
    headers: { Origin: 'https://evil.attacker.test', Authorization: `Bearer ${alice.token}` },
    body: { title: 'CSRF Test', durationMs: 100, payload: validStream }
  }), { env: { DB: db } });
  assert.equal(csrfOrigin.status, 403);

  const csrfFetchSite = await replaysFn.DELETE(makeRequest('https://openvoxel.space.fast/api/replays?id=rep_12345678', {
    method: 'DELETE',
    headers: { 'Sec-Fetch-Site': 'cross-site', Authorization: `Bearer ${alice.token}` }
  }), { env: { DB: db } });
  assert.equal(csrfFetchSite.status, 403);

  // Max 25 replays per user quota
  for (let i = 0; i < 25; i++) {
    const r = await replaysFn.POST(makeRequest('https://openvoxel.space.fast/api/replays', {
      method: 'POST',
      headers: { Origin: 'https://openvoxel.space.fast', Authorization: `Bearer ${alice.token}` },
      body: { title: `Build #${i + 1}`, durationMs: 100, payload: validStream }
    }), { env: { DB: db } });
    assert.equal(r.status, 201);
  }
  const overQuota = await replaysFn.POST(makeRequest('https://openvoxel.space.fast/api/replays', {
    method: 'POST',
    headers: { Origin: 'https://openvoxel.space.fast', Authorization: `Bearer ${alice.token}` },
    body: { title: 'Build #26 Over Limit', durationMs: 100, payload: validStream }
  }), { env: { DB: db } });
  assert.equal(overQuota.status, 403);
  const oqData = await overQuota.json();
  assert.equal(oqData.code, 'QUOTA_EXCEEDED');

  // Generic 500 error does NOT leak internal DB error message
  const brokenDb = {
    prepare() {
      return {
        bind() { return this; },
        async first() { throw new Error('SENSITIVE_SQL_PASSWORD_LEAK'); },
        async all() { throw new Error('SENSITIVE_SQL_PASSWORD_LEAK'); },
        async run() { throw new Error('SENSITIVE_SQL_PASSWORD_LEAK'); }
      };
    }
  };
  const errRes = await replaysFn.GET(makeRequest('https://openvoxel.space.fast/api/replays'), { env: { DB: brokenDb } });
  assert.equal(errRes.status, 500);
  const errText = await errRes.text();
  assert.ok(!errText.includes('SENSITIVE_SQL_PASSWORD_LEAK'), '500 response must not leak raw err.message');

  // Prototype-safe JSON parsing on backend POST
  const protoRaw = '{"__proto__":{"backendPolluted":true},"title":"Safe Replay","durationMs":100,"payload":"{\\"__ovReplay\\":1,\\"h\\":{\\"seed\\":1},\\"dur\\":100,\\"sk\\":[\\"steve\\"],\\"p\\":[],\\"b\\":[],\\"e\\":[],\\"k\\":[]}"}';
  const protoRes = await replaysFn.POST(makeRequest('https://openvoxel.space.fast/api/replays', {
    method: 'POST',
    headers: { Origin: 'https://openvoxel.space.fast', Authorization: `Bearer ${alice.token}`, 'Content-Type': 'application/json' },
    body: protoRaw
  }), { env: { DB: createMockMySqlDB() } });
  assert.equal(({}).backendPolluted, undefined, 'Backend JSON parsing must never pollute Object.prototype');
  assert.ok(protoRes.status === 401 || protoRes.status === 201);
});

// -----------------------------------------------------------------------------
// 8. Browse sorting (newest vs popular), pagination & search filtering
// -----------------------------------------------------------------------------
await runTest('Browse endpoint supports newest/popular sorting, pagination, and search query', async () => {
  const db = createMockMySqlDB();
  const alice = await registerUser(db, 'AliceSort', 'Passw0rd123!');
  const bob = await registerUser(db, 'BobSort', 'Passw0rd456!');
  const stream = JSON.stringify({ __ovReplay: 1, h: { seed: 1 }, dur: 500, sk: ['steve'], p: [], b: [], e: [], k: [] });

  async function pub(title) {
    const r = await replaysFn.POST(makeRequest('https://openvoxel.space.fast/api/replays', {
      method: 'POST',
      headers: { Origin: 'https://openvoxel.space.fast', Authorization: `Bearer ${alice.token}` },
      body: { title, durationMs: 500, visibility: 'public', payload: stream }
    }), { env: { DB: db } });
    return (await r.json()).replay;
  }

  const r1 = await pub('Alpha Tower');
  // Adjust created_at deterministically to guarantee distinct timestamps
  db.tables.get('ov_replays').rows.find((r) => r.id === r1.id).created_at = 1000;
  const r2 = await pub('Beta Bridge');
  db.tables.get('ov_replays').rows.find((r) => r.id === r2.id).created_at = 2000;
  const r3 = await pub('Gamma Castle');
  db.tables.get('ov_replays').rows.find((r) => r.id === r3.id).created_at = 3000;

  // Like r1 twice (alice + bob) so r1 is most popular
  for (const u of [alice, bob]) {
    await replaysFn.POST(makeRequest('https://openvoxel.space.fast/api/replays', {
      method: 'POST',
      headers: { Origin: 'https://openvoxel.space.fast', Authorization: `Bearer ${u.token}` },
      body: { action: 'like', id: r1.id }
    }), { env: { DB: db } });
  }

  const newest = await (await replaysFn.GET(makeRequest('https://openvoxel.space.fast/api/replays?sort=newest&limit=2&offset=0'), { env: { DB: db } })).json();
  assert.equal(newest.replays.length, 2);
  assert.equal(newest.replays[0].id, r3.id);
  assert.equal(newest.replays[1].id, r2.id);
  assert.equal(newest.pagination.total, 3);
  assert.equal(newest.pagination.hasMore, true);

  const page2 = await (await replaysFn.GET(makeRequest('https://openvoxel.space.fast/api/replays?sort=newest&limit=2&offset=2'), { env: { DB: db } })).json();
  assert.equal(page2.replays.length, 1);
  assert.equal(page2.replays[0].id, r1.id);
  assert.equal(page2.pagination.hasMore, false);

  const popular = await (await replaysFn.GET(makeRequest('https://openvoxel.space.fast/api/replays?sort=popular&limit=3'), { env: { DB: db } })).json();
  assert.equal(popular.replays[0].id, r1.id, 'Most-liked replay must rank first under sort=popular');

  const searched = await (await replaysFn.GET(makeRequest('https://openvoxel.space.fast/api/replays?q=bridge'), { env: { DB: db } })).json();
  assert.equal(searched.replays.length, 1);
  assert.equal(searched.replays[0].id, r2.id);
});

// -----------------------------------------------------------------------------
// 9. Client UI XSS escaping + build.mjs static source hygiene compliance
// -----------------------------------------------------------------------------
await runTest('Client UI markup strictly escapes XSS payloads, drops SVG thumbnails, and passes build.mjs source checks', async () => {
  const { Replays } = loadReplaysClient();
  const maliciousItem = {
    id: 'rep_" onclick="alert(1)',
    title: '<script>alert("xss")</script>Castle',
    ownerName: '<img src=x onerror=alert(2)>',
    description: '"><svg onload=alert(3)>',
    worldMode: 'default<script>',
    visibility: 'public',
    durationMs: 42000,
    eventCount: 128,
    views: 5,
    likes: 2,
    thumbData: 'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+'
  };

  const html = Replays.renderReplayCardHtml(maliciousItem, { isMine: true, liked: false });
  assert.ok(!html.includes('<script>'), 'Raw <script> tag must never appear in card HTML');
  assert.ok(!html.includes('<img src=x'), 'Raw injected <img> tag must never appear');
  assert.ok(!html.includes('<svg'), 'Raw injected <svg> tag must never appear');
  assert.ok(!html.includes('data:image/svg+xml'), 'SVG thumbnail must be stripped/ignored');
  assert.ok(!html.includes('" onclick="alert(1)"'), 'Attribute breakout must be escaped');
  assert.ok(html.includes('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;Castle'), 'Title must be HTML-escaped');
  assert.ok(html.includes('ov-rep-thumb-empty'), 'Fallback placeholder rendered instead of SVG thumb');

  // Verify build.mjs static hygiene rules on src/replays.js (zero external URLs, zero </script, zero <link)
  const srcCode = fs.readFileSync(path.join(SRC, 'replays.js'), 'utf8');
  assert.equal(/https?:\/\//i.test(srcCode), false, 'src/replays.js must not contain hardcoded external URLs');
  assert.equal(/<\/script/i.test(srcCode), false, 'src/replays.js must not contain </script tags');
  assert.equal(/<link\b/i.test(srcCode), false, 'src/replays.js must not contain <link tags');
});

console.log(`\nResults: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
