#!/usr/bin/env node
/**
 * OpenVoxel — Resource Pack & Schematic Registry Test Suite
 *
 * Tests:
 *  1. Backend /api/packs with env.STORAGE (private upload/get/delete) & MySQL fallback
 *  2. Strict payload validation (reject SVG, HTML, JS, non-PNG, oversized PNG, bad hex,
 *     invalid tile keys, >128 tiles, bad preview colors, oversized schematics, invalid block IDs)
 *  3. Prototype pollution blocking (__proto__, constructor, prototype)
 *  4. Remix lineage (parent_id, remix_count increment, ?remixesOf= query, kind mismatch guard)
 *  5. Deduplicated like toggle (ov_pack_likes) & sorting (newest, popular, downloads)
 *  6. Auth binding, owner-only delete, 20-pack user quota
 *  7. Strict CORS allowlist, Origin / Sec-Fetch-Site CSRF checks, security headers & safe 500s
 *  8. Client MC.Packs: 3 built-in starter packs, 16x16 atlas hot-swap, WebGL re-upload,
 *     localStorage persistence, lossless reset, schematic<->blueprint conversion, and XSS escaping
 *
 * Usage: node tests/test_packs.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

import * as packsApi from '../functions/api/packs.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

// =============================================================================
// Minimal Valid PNG Builder (exact magic + IHDR with configurable width/height)
// =============================================================================

function makePngDataUri(width, height) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData[8] = 8; // bit depth
  ihdrData[9] = 6; // RGBA
  ihdrData[10] = 0;
  ihdrData[11] = 0;
  ihdrData[12] = 0;

  const ihdrLen = Buffer.alloc(4);
  ihdrLen.writeUInt32BE(13, 0);
  const ihdrType = Buffer.from('IHDR', 'ascii');
  const ihdrCrc = Buffer.alloc(4); // placeholder CRC for header parser tests

  const iend = Buffer.from([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
  const raw = Buffer.concat([sig, ihdrLen, ihdrType, ihdrData, ihdrCrc, iend]);
  return 'data:image/png;base64,' + raw.toString('base64');
}

function makeSolidTile(hex) {
  return new Array(256).fill(hex);
}

// =============================================================================
// Mock MySQL-Compatible DB & Spacefast env.STORAGE
// =============================================================================

function sha256Hex(str) {
  return crypto.createHash('sha256').update(String(str)).digest('hex');
}

function createMockEnv({ withStorage = true, throwOnSelect = false } = {}) {
  const tables = {
    ov_users: [],
    ov_sessions: [],
    ov_packs: [],
    ov_pack_likes: []
  };
  const storageObjects = new Map();
  const storageCalls = { upload: [], get: [], delete: [] };
  const executedSql = [];

  function norm(sql) {
    return String(sql).replace(/\s+/g, ' ').trim();
  }

  function prepare(rawSql) {
    const sql = norm(rawSql);
    if (/\bAUTOINCREMENT\b/i.test(sql)) throw new Error(`Forbidden SQLite syntax: ${sql}`);
    if (/\bINSERT\s+OR\s+REPLACE\b/i.test(sql)) throw new Error(`Forbidden SQLite syntax: ${sql}`);
    if (/\bstrftime\s*\(/i.test(sql)) throw new Error(`Forbidden SQLite syntax: ${sql}`);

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
        executedSql.push({ sql, params: params.slice() });
        if (throwOnSelect && /FROM ov_packs/i.test(sql)) {
          throw new Error('SUPER_SECRET_MYSQL_DSN_PASSWORD_LEAK_TEST');
        }
        return { results: runSelect(sql, params) };
      },
      async run() {
        executedSql.push({ sql, params: params.slice() });
        return runWrite(sql, params);
      }
    };
    return stmt;
  }

  function runSelect(sql, p) {
    if (/FROM ov_sessions WHERE token_hash = \?/i.test(sql)) {
      return tables.ov_sessions.filter((r) => r.token_hash === p[0]).map((r) => ({ ...r }));
    }
    if (/FROM ov_users WHERE id = \?/i.test(sql)) {
      return tables.ov_users.filter((r) => r.id === p[0]).map((r) => ({ ...r }));
    }
    if (/SELECT COUNT\(\*\) AS cnt FROM ov_packs WHERE author_id = \?/i.test(sql)) {
      const cnt = tables.ov_packs.filter((r) => r.author_id === p[0]).length;
      return [{ cnt }];
    }
    if (/FROM ov_pack_likes WHERE pack_id = \? AND user_id = \?/i.test(sql)) {
      return tables.ov_pack_likes.filter((r) => r.pack_id === p[0] && r.user_id === p[1]).map((r) => ({ ...r }));
    }
    if (/FROM ov_packs WHERE id = \?/i.test(sql)) {
      return tables.ov_packs.filter((r) => r.id === p[0]).map((r) => ({ ...r }));
    }
    if (/FROM ov_packs\b/i.test(sql)) {
      let rows = tables.ov_packs.map((r) => ({ ...r }));
      let pi = 0;
      if (/kind = \?/i.test(sql)) {
        const k = p[pi++];
        rows = rows.filter((r) => r.kind === k);
      }
      if (/parent_id = \?/i.test(sql)) {
        const pid = p[pi++];
        rows = rows.filter((r) => r.parent_id === pid);
      }
      if (/author_id = \?/i.test(sql)) {
        const aid = p[pi++];
        rows = rows.filter((r) => r.author_id === aid);
      }
      if (/ORDER BY created_at DESC/i.test(sql)) {
        rows.sort((a, b) => b.created_at - a.created_at);
      } else if (/ORDER BY downloads DESC/i.test(sql)) {
        rows.sort((a, b) => (b.downloads - a.downloads) || (b.likes - a.likes) || (b.created_at - a.created_at));
      } else {
        rows.sort((a, b) => (b.likes - a.likes) || (b.downloads - a.downloads) || (b.created_at - a.created_at));
      }
      const limit = Number(p[pi++]) || 50;
      const offset = Number(p[pi++]) || 0;
      const sliced = rows.slice(offset, offset + limit);
      // Verify payload_blob exclusion in browse SELECT
      if (!/payload_blob/i.test(sql)) {
        return sliced.map((r) => {
          const copy = { ...r };
          delete copy.payload_blob;
          return copy;
        });
      }
      return sliced;
    }
    return [];
  }

  function runWrite(sql, p) {
    if (/^CREATE TABLE IF NOT EXISTS/i.test(sql)) {
      return { success: true };
    }
    if (/^INSERT INTO ov_packs/i.test(sql)) {
      tables.ov_packs.push({
        id: p[0],
        kind: p[1],
        name: p[2],
        description: p[3],
        version: p[4],
        author_id: p[5],
        author_name: p[6],
        parent_id: p[7],
        remix_count: 0,
        downloads: 0,
        likes: 0,
        tile_count: p[8],
        preview_json: p[9],
        storage_id: p[10],
        payload_blob: p[11],
        byte_size: p[12],
        created_at: p[13],
        updated_at: p[14]
      });
      return { success: true };
    }
    if (/UPDATE ov_packs SET remix_count = remix_count \+ 1, updated_at = \? WHERE id = \?/i.test(sql)) {
      const row = tables.ov_packs.find((r) => r.id === p[1]);
      if (row) {
        row.remix_count += 1;
        row.updated_at = p[0];
      }
      return { success: true };
    }
    if (/UPDATE ov_packs SET downloads = downloads \+ 1 WHERE id = \?/i.test(sql)) {
      const row = tables.ov_packs.find((r) => r.id === p[0]);
      if (row) row.downloads += 1;
      return { success: true };
    }
    if (/UPDATE ov_packs SET likes = likes \+ 1 WHERE id = \?/i.test(sql)) {
      const row = tables.ov_packs.find((r) => r.id === p[0]);
      if (row) row.likes += 1;
      return { success: true };
    }
    if (/UPDATE ov_packs SET likes = CASE WHEN likes > 0 THEN likes - 1 ELSE 0 END WHERE id = \?/i.test(sql)) {
      const row = tables.ov_packs.find((r) => r.id === p[0]);
      if (row) row.likes = Math.max(0, row.likes - 1);
      return { success: true };
    }
    if (/^INSERT INTO ov_pack_likes/i.test(sql)) {
      tables.ov_pack_likes.push({ pack_id: p[0], user_id: p[1], created_at: p[2] });
      return { success: true };
    }
    if (/^DELETE FROM ov_pack_likes WHERE pack_id = \? AND user_id = \?/i.test(sql)) {
      tables.ov_pack_likes = tables.ov_pack_likes.filter((r) => !(r.pack_id === p[0] && r.user_id === p[1]));
      return { success: true };
    }
    if (/^DELETE FROM ov_pack_likes WHERE pack_id = \?/i.test(sql)) {
      tables.ov_pack_likes = tables.ov_pack_likes.filter((r) => r.pack_id !== p[0]);
      return { success: true };
    }
    if (/^DELETE FROM ov_packs WHERE id = \?/i.test(sql)) {
      tables.ov_packs = tables.ov_packs.filter((r) => r.id !== p[0]);
      return { success: true };
    }
    if (/^DELETE FROM ov_sessions WHERE token_hash = \?/i.test(sql)) {
      tables.ov_sessions = tables.ov_sessions.filter((r) => r.token_hash !== p[0]);
      return { success: true };
    }
    return { success: true };
  }

  function seedUser(id, username, rawToken) {
    tables.ov_users.push({ id, username });
    tables.ov_sessions.push({
      token_hash: sha256Hex(rawToken),
      user_id: id,
      expires_at: Date.now() + 3600 * 1000
    });
  }

  const storage = withStorage
    ? {
        async upload(blob, options = {}) {
          const text = typeof blob.text === 'function' ? await blob.text() : String(blob);
          const id = crypto.randomBytes(16).toString('hex');
          storageObjects.set(id, { text, options });
          storageCalls.upload.push({ id, options, size: text.length });
          return {
            id,
            public: Boolean(options.public),
            contentType: blob.type || 'application/json',
            size: text.length,
            url: `/storage/${id}`
          };
        },
        async get(id) {
          storageCalls.get.push(id);
          const entry = storageObjects.get(id);
          if (!entry) return null;
          return new Response(entry.text, {
            status: 200,
            headers: { 'Content-Type': 'application/json' }
          });
        },
        async delete(id) {
          storageCalls.delete.push(id);
          storageObjects.delete(id);
        }
      }
    : undefined;

  return {
    env: { DB: { prepare }, STORAGE: storage },
    tables,
    storageObjects,
    storageCalls,
    executedSql,
    seedUser
  };
}

function makeReq(url, { method = 'GET', token = null, origin = 'https://openvoxel.space.fast', headers = {}, body = undefined, rawBody = undefined } = {}) {
  const h = new Headers(headers);
  if (origin !== null) h.set('Origin', origin);
  if (token) h.set('Authorization', `Bearer ${token}`);
  if (body !== undefined || rawBody !== undefined) h.set('Content-Type', 'application/json');
  const init = { method, headers: h };
  if (rawBody !== undefined) init.body = rawBody;
  else if (body !== undefined) init.body = JSON.stringify(body);
  return new Request(url, init);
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
    console.error('       ', err && err.stack ? err.stack : err);
  }
}

console.log('Running Resource Pack & Schematic Registry tests...\n');

// -----------------------------------------------------------------------------
// 1. Resource Pack Publish / Browse / Get / Delete with env.STORAGE
// -----------------------------------------------------------------------------
await runTest('Resource pack publish/browse/get/delete uses private env.STORAGE & increments downloads', async () => {
  const mock = createMockEnv({ withStorage: true });
  const tokenA = 'tok_user_a_1234567890abcdef';
  mock.seedUser('usr_a', 'AliceBuilder', tokenA);

  const pubReq = makeReq('https://openvoxel.space.fast/api/packs', {
    method: 'POST',
    token: tokenA,
    body: {
      kind: 'resource_pack',
      name: 'Emerald Crisp',
      description: 'Vibrant emerald grass and polished stone',
      version: '1.2.0',
      authorId: 'SPOOFED_ADMIN',
      authorName: 'FakeAdmin',
      previewColors: ['#5ea83c', '#7d7d7d', '#40e8ec'],
      payload: {
        tiles: {
          GRASS_TOP: makeSolidTile('#5ea83c'),
          STONE: makeSolidTile('#7d7d7d'),
          DIAMOND_ORE: makePngDataUri(16, 16)
        }
      }
    }
  });

  const pubRes = await packsApi.POST(pubReq, { env: mock.env });
  assert.equal(pubRes.status, 201);
  const pubJson = await pubRes.json();
  assert.equal(pubJson.ok, true);
  assert.equal(pubJson.storageMode, 'object_storage');
  assert.equal(pubJson.pack.authorId, 'usr_a', 'author_id must be bound to session user');
  assert.equal(pubJson.pack.authorName, 'AliceBuilder');
  assert.equal(pubJson.pack.tileCount, 3);
  assert.equal(mock.storageCalls.upload.length, 1);
  assert.equal(mock.storageCalls.upload[0].options.public, false, 'STORAGE upload must be private');
  assert.equal(mock.tables.ov_packs[0].payload_blob, '', 'DB payload_blob must stay empty when STORAGE used');

  // Browse listing must NOT return payload_blob
  const listRes = await packsApi.GET(
    makeReq('https://openvoxel.space.fast/api/packs?kind=resource_pack&sort=newest'),
    { env: mock.env }
  );
  assert.equal(listRes.status, 200);
  const listJson = await listRes.json();
  assert.equal(listJson.ok, true);
  assert.equal(listJson.items.length, 1);
  assert.equal(listJson.items[0].payload, undefined);
  assert.equal(listJson.items[0].payload_blob, undefined);

  // Fetch full payload & verify downloads increment
  const getRes = await packsApi.GET(
    makeReq(`https://openvoxel.space.fast/api/packs?id=${pubJson.pack.id}`),
    { env: mock.env }
  );
  assert.equal(getRes.status, 200);
  const getJson = await getRes.json();
  assert.equal(getJson.ok, true);
  assert.equal(getJson.pack.downloads, 1);
  assert.equal(getJson.pack.payload.tiles.GRASS_TOP.length, 256);
  assert.equal(getJson.pack.payload.tiles.GRASS_TOP[0], '#5ea83c');
  assert.ok(getJson.pack.payload.tiles.DIAMOND_ORE.startsWith('data:image/png;base64,'));
  assert.equal(mock.storageCalls.get.length, 1);

  // Owner delete cleans up env.STORAGE object
  const delRes = await packsApi.DELETE(
    makeReq(`https://openvoxel.space.fast/api/packs?id=${pubJson.pack.id}`, { method: 'DELETE', token: tokenA }),
    { env: mock.env }
  );
  assert.equal(delRes.status, 200);
  const delJson = await delRes.json();
  assert.equal(delJson.deleted, true);
  assert.equal(mock.storageCalls.delete.length, 1);
  assert.equal(mock.storageObjects.size, 0);
});

// -----------------------------------------------------------------------------
// 2. MySQL payload_blob Fallback when env.STORAGE is Absent
// -----------------------------------------------------------------------------
await runTest('Automatic MySQL payload_blob fallback when env.STORAGE is absent', async () => {
  const mock = createMockEnv({ withStorage: false });
  const token = 'tok_fallback_1234567890abcdef';
  mock.seedUser('usr_fb', 'FallbackCraft', token);

  const pubRes = await packsApi.POST(
    makeReq('https://openvoxel.space.fast/api/packs', {
      method: 'POST',
      token,
      body: {
        kind: 'schematic',
        name: 'Mini Arch',
        version: '1.0.0',
        payload: {
          size: [3, 4, 1],
          palette: ['STONE_BRICKS', 'LANTERN'],
          voxels: [[0, 0, 0, 0], [0, 1, 0, 0], [0, 2, 0, 0], [1, 2, 0, 0], [2, 0, 0, 0], [2, 1, 0, 0], [2, 2, 0, 0], [1, 1, 0, 1]]
        }
      }
    }),
    { env: mock.env }
  );
  assert.equal(pubRes.status, 201);
  const pubJson = await pubRes.json();
  assert.equal(pubJson.storageMode, 'db_fallback');
  assert.equal(mock.tables.ov_packs[0].storage_id, '');
  assert.ok(mock.tables.ov_packs[0].payload_blob.length > 20);

  // Listing still excludes payload_blob
  const listRes = await packsApi.GET(makeReq('https://openvoxel.space.fast/api/packs?kind=schematic'), { env: mock.env });
  const listJson = await listRes.json();
  assert.equal(listJson.items.length, 1);
  assert.equal(listJson.items[0].payload, undefined);

  // Single GET hydrates from payload_blob
  const getRes = await packsApi.GET(makeReq(`https://openvoxel.space.fast/api/packs?id=${pubJson.pack.id}`), { env: mock.env });
  const getJson = await getRes.json();
  assert.equal(getJson.ok, true);
  assert.deepEqual(getJson.pack.payload.size, [3, 4, 1]);
  assert.equal(getJson.pack.payload.voxels.length, 8);
});

// -----------------------------------------------------------------------------
// 3. Strict Schema & Security Payload Rejection
// -----------------------------------------------------------------------------
await runTest('Strictly rejects SVG, HTML, JS, non-PNG, oversized PNG, bad hex, invalid tile keys, >128 tiles, bad preview colors', async () => {
  const mock = createMockEnv({ withStorage: true });
  const token = 'tok_sec_test_1234567890abcdef';
  mock.seedUser('usr_sec', 'SecTester', token);

  const badPayloads = [
    {
      label: 'SVG data URI',
      body: {
        kind: 'resource_pack', name: 'Bad SVG',
        payload: { tiles: { STONE: 'data:image/svg+xml;base64,' + Buffer.from('<svg onload="alert(1)"/>').toString('base64') } }
      }
    },
    {
      label: 'HTML data URI',
      body: {
        kind: 'resource_pack', name: 'Bad HTML',
        payload: { tiles: { STONE: 'data:text/html;base64,' + Buffer.from('<script>alert(1)</script>').toString('base64') } }
      }
    },
    {
      label: 'JS URI',
      body: {
        kind: 'resource_pack', name: 'Bad JS',
        payload: { tiles: { STONE: 'javascript:alert(1)' } }
      }
    },
    {
      label: 'JPEG non-PNG data URI',
      body: {
        kind: 'resource_pack', name: 'Bad JPEG',
        payload: { tiles: { STONE: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/' } }
      }
    },
    {
      label: 'Spoofed PNG magic bytes',
      body: {
        kind: 'resource_pack', name: 'Fake PNG',
        payload: { tiles: { STONE: 'data:image/png;base64,' + Buffer.from('<script>alert(1)</script>paddingpaddingpadding').toString('base64') } }
      }
    },
    {
      label: 'Oversized 32x32 PNG tile',
      body: {
        kind: 'resource_pack', name: 'Big PNG',
        payload: { tiles: { STONE: makePngDataUri(32, 32) } }
      }
    },
    {
      label: 'Bad hex color in pixel array',
      body: {
        kind: 'resource_pack', name: 'Bad Hex',
        payload: { tiles: { STONE: ['red', ...new Array(255).fill('#ffffff')] } }
      }
    },
    {
      label: 'Oversized pixel array (300 entries)',
      body: {
        kind: 'resource_pack', name: 'Oversized Array',
        payload: { tiles: { STONE: new Array(300).fill('#ffffff') } }
      }
    },
    {
      label: 'Invalid tile key',
      body: {
        kind: 'resource_pack', name: 'Bad Key',
        payload: { tiles: { '../EVIL_TILE': makeSolidTile('#ffffff') } }
      }
    },
    {
      label: 'More than 128 tiles',
      body: (() => {
        const tiles = {};
        const keys = [
          'GRASS_TOP','GRASS_SIDE','DIRT','STONE','COBBLESTONE','SAND','SANDSTONE_TOP','SANDSTONE_SIDE','GRAVEL','CLAY',
          'SNOW','ICE','BEDROCK','WATER','LAVA','OAK_LOG_SIDE','OAK_LOG_TOP','OAK_PLANKS','OAK_LEAVES','BIRCH_LOG_SIDE',
          'BIRCH_LOG_TOP','BIRCH_PLANKS','BIRCH_LEAVES','SPRUCE_LOG_SIDE','SPRUCE_LOG_TOP','SPRUCE_PLANKS','SPRUCE_LEAVES',
          'COAL_ORE','IRON_ORE','GOLD_ORE','DIAMOND_ORE','REDSTONE_ORE','CRAFTING_TOP','CRAFTING_SIDE','FURNACE_FRONT',
          'FURNACE_LIT_FRONT','FURNACE_SIDE','FURNACE_TOP','CHEST_FRONT','CHEST_SIDE','CHEST_TOP','TORCH','GLASS','BRICKS',
          'TNT_TOP','TNT_SIDE','TNT_BOTTOM','CACTUS_TOP','CACTUS_SIDE','TALL_GRASS','POPPY','DANDELION','SUGAR_CANE',
          'LADDER','WOOL','CRACK_0','CRACK_1','CRACK_2','CRACK_3','CRACK_4','CRACK_5','CRACK_6','CRACK_7','WHITE','OBSIDIAN',
          'NETHERRACK','GLOWSTONE','PORTAL','OAK_DOOR','BED_TOP','BED_SIDE','MOSSY_COBBLE','FIRE','OAK_FENCE','BOOKSHELF_SIDE',
          'LAPIS_ORE','EMERALD_ORE','END_STONE','END_PORTAL_FRAME_TOP','END_PORTAL_FRAME_SIDE','END_PORTAL_EYE',
          'END_PORTAL_STARFIELD','ENCHANTING_TOP','ENCHANTING_SIDE','ENCHANTING_BOTTOM','FARMLAND_DRY','FARMLAND_WET',
          'WHEAT_0','WHEAT_1','WHEAT_2','WHEAT_3','REDSTONE_WIRE_DOT','REDSTONE_WIRE_LINE','REDSTONE_TORCH_ON',
          'REDSTONE_TORCH_OFF','LEVER_BASE','REDSTONE_LAMP_OFF','REDSTONE_LAMP_ON','DRAGON_EGG','GRASS_TOP_GRAY',
          'GRASS_SIDE_OVERLAY','LEAVES_OAK_GRAY','CHEST_LATCH','ANVIL_TOP','ANVIL_SIDE','BREWING_BASE','BREWING_STAND',
          'NETHER_BRICK','NETHER_WART_0','NETHER_WART_1','NETHER_WART_2','NETHER_WART_3','SOUL_SAND','STONE_BRICKS',
          'STONE_BRICKS_MOSSY','STONE_BRICKS_CRACKED','STONE_BRICKS_CHISELED','IRON_BARS','WITHER_SKULL_FRONT',
          'WITHER_SKULL_SIDE','RAIL_STRAIGHT','RAIL_CURVED','POWERED_RAIL_OFF','POWERED_RAIL_ON','PISTON_TOP',
          'PISTON_TOP_STICKY','PISTON_SIDE','PISTON_BOTTOM','PISTON_INNER'
        ];
        for (let i = 0; i < 129; i++) tiles[keys[i]] = makeSolidTile('#112233');
        return { kind: 'resource_pack', name: 'Too Many Tiles', payload: { tiles } };
      })()
    },
    {
      label: 'Bad preview color CSS injection',
      body: {
        kind: 'resource_pack', name: 'Bad Preview Color',
        previewColors: ['#112233;background:url(javascript:alert(1))'],
        payload: { tiles: { STONE: makeSolidTile('#888888') } }
      }
    },
    {
      label: 'Oversized schematic axis (>64)',
      body: {
        kind: 'schematic', name: 'Giant Box',
        payload: { size: [65, 4, 4], palette: ['STONE'], voxels: [[0, 0, 0, 0]] }
      }
    },
    {
      label: 'Non-positive schematic axis',
      body: {
        kind: 'schematic', name: 'Zero Box',
        payload: { size: [0, 4, 4], palette: ['STONE'], voxels: [[0, 0, 0, 0]] }
      }
    },
    {
      label: 'Invalid block ID in schematic palette',
      body: {
        kind: 'schematic', name: 'Fake Block',
        payload: { size: [2, 2, 2], palette: ['NONEXISTENT_BLOCK_999'], voxels: [[0, 0, 0, 0]] }
      }
    },
    {
      label: 'Out-of-bounds schematic voxel',
      body: {
        kind: 'schematic', name: 'OOB Voxel',
        payload: { size: [2, 2, 2], palette: ['STONE'], voxels: [[2, 0, 0, 0]] }
      }
    }
  ];

  for (const tc of badPayloads) {
    const res = await packsApi.POST(
      makeReq('https://openvoxel.space.fast/api/packs', { method: 'POST', token, body: tc.body }),
      { env: mock.env }
    );
    assert.equal(res.status, 400, `Expected 400 for "${tc.label}", got ${res.status}`);
  }
  assert.equal(mock.tables.ov_packs.length, 0);
});

// -----------------------------------------------------------------------------
// 4. Prototype Pollution Blocking
// -----------------------------------------------------------------------------
await runTest('Blocks __proto__, constructor, and prototype keys in JSON payloads', async () => {
  const mock = createMockEnv({ withStorage: true });
  const token = 'tok_proto_1234567890abcdef';
  mock.seedUser('usr_p', 'ProtoGuard', token);

  const attacks = [
    '{"kind":"resource_pack","name":"Proto1","__proto__":{"polluted":true},"payload":{"tiles":{"STONE":[]}}}',
    '{"kind":"resource_pack","name":"Proto2","payload":{"tiles":{"constructor":[]}}}',
    '{"kind":"resource_pack","name":"Proto3","payload":{"prototype":{"evil":1},"tiles":{"STONE":[]}}}'
  ];

  for (const rawBody of attacks) {
    const res = await packsApi.POST(
      makeReq('https://openvoxel.space.fast/api/packs', { method: 'POST', token, rawBody }),
      { env: mock.env }
    );
    assert.equal(res.status, 400);
    const json = await res.json();
    assert.match(json.error, /Forbidden object key/i);
  }
  assert.equal(({}).polluted, undefined);
});

// -----------------------------------------------------------------------------
// 5. Remix Lineage (parent_id, remix_count, ?remixesOf=)
// -----------------------------------------------------------------------------
await runTest('Remix lineage tracks parent_id, increments remix_count, and filters via ?remixesOf=', async () => {
  const mock = createMockEnv({ withStorage: true });
  const tokenA = 'tok_remix_a_1234567890abcdef';
  const tokenB = 'tok_remix_b_1234567890abcdef';
  mock.seedUser('usr_ra', 'OriginAuthor', tokenA);
  mock.seedUser('usr_rb', 'Remixer', tokenB);

  const parentRes = await packsApi.POST(
    makeReq('https://openvoxel.space.fast/api/packs', {
      method: 'POST', token: tokenA,
      body: {
        kind: 'resource_pack', name: 'Base Stone Pack', version: '1.0.0',
        payload: { tiles: { STONE: makeSolidTile('#777777') } }
      }
    }),
    { env: mock.env }
  );
  const parentId = (await parentRes.json()).pack.id;

  const remix1Res = await packsApi.POST(
    makeReq('https://openvoxel.space.fast/api/packs', {
      method: 'POST', token: tokenB,
      body: {
        kind: 'resource_pack', name: 'Base Stone Mossy Remix', version: '1.1.0',
        parent_id: parentId,
        payload: { tiles: { STONE: makeSolidTile('#5a7a5a') } }
      }
    }),
    { env: mock.env }
  );
  assert.equal(remix1Res.status, 201);
  const remix1 = (await remix1Res.json()).pack;
  assert.equal(remix1.parentId, parentId);

  // Cross-kind remix must be rejected
  const badKindRemix = await packsApi.POST(
    makeReq('https://openvoxel.space.fast/api/packs', {
      method: 'POST', token: tokenB,
      body: {
        kind: 'schematic', name: 'Wrong Kind Remix', parentId,
        payload: { size: [1, 1, 1], palette: ['STONE'], voxels: [[0, 0, 0, 0]] }
      }
    }),
    { env: mock.env }
  );
  assert.equal(badKindRemix.status, 400);

  // Parent remix_count incremented
  const parentGet = await (await packsApi.GET(makeReq(`https://openvoxel.space.fast/api/packs?id=${parentId}`), { env: mock.env })).json();
  assert.equal(parentGet.pack.remixCount, 1);

  // Query remixesOf=<parentId>
  const remixesRes = await packsApi.GET(makeReq(`https://openvoxel.space.fast/api/packs?remixesOf=${parentId}`), { env: mock.env });
  const remixesJson = await remixesRes.json();
  assert.equal(remixesJson.items.length, 1);
  assert.equal(remixesJson.items[0].id, remix1.id);
});

// -----------------------------------------------------------------------------
// 6. Deduplicated Like Toggle, Owner-Only Delete & 20-Pack Quota
// -----------------------------------------------------------------------------
await runTest('Deduplicated likes, owner-only delete, and 20-pack per-user quota enforced', async () => {
  const mock = createMockEnv({ withStorage: true });
  const tokenA = 'tok_quota_a_1234567890abcdef';
  const tokenB = 'tok_quota_b_1234567890abcdef';
  mock.seedUser('usr_qa', 'OwnerA', tokenA);
  mock.seedUser('usr_qb', 'OtherB', tokenB);

  // Publish pack as OwnerA
  const pRes = await packsApi.POST(
    makeReq('https://openvoxel.space.fast/api/packs', {
      method: 'POST', token: tokenA,
      body: { kind: 'resource_pack', name: 'Pack 1', payload: { tiles: { DIRT: makeSolidTile('#885533') } } }
    }),
    { env: mock.env }
  );
  const packId = (await pRes.json()).pack.id;

  // Unauthenticated like rejected
  const unauthLike = await packsApi.POST(
    makeReq('https://openvoxel.space.fast/api/packs', { method: 'POST', body: { action: 'like', id: packId } }),
    { env: mock.env }
  );
  assert.equal(unauthLike.status, 401);

  // User B likes -> 1, likes again -> toggle off -> 0, likes again -> 1
  const l1 = await (await packsApi.POST(
    makeReq('https://openvoxel.space.fast/api/packs', { method: 'POST', token: tokenB, body: { action: 'like', id: packId } }),
    { env: mock.env }
  )).json();
  assert.equal(l1.liked, true);
  assert.equal(l1.likes, 1);

  const l2 = await (await packsApi.POST(
    makeReq('https://openvoxel.space.fast/api/packs', { method: 'POST', token: tokenB, body: { action: 'like', id: packId } }),
    { env: mock.env }
  )).json();
  assert.equal(l2.liked, false);
  assert.equal(l2.likes, 0);

  // Owner-only delete: User B gets 403
  const forbiddenDel = await packsApi.DELETE(
    makeReq(`https://openvoxel.space.fast/api/packs?id=${packId}`, { method: 'DELETE', token: tokenB }),
    { env: mock.env }
  );
  assert.equal(forbiddenDel.status, 403);

  // Fill remaining 19 packs for OwnerA (total 20)
  for (let i = 2; i <= 20; i++) {
    const r = await packsApi.POST(
      makeReq('https://openvoxel.space.fast/api/packs', {
        method: 'POST', token: tokenA,
        body: { kind: 'resource_pack', name: `Pack ${i}`, payload: { tiles: { DIRT: makeSolidTile('#885533') } } }
      }),
      { env: mock.env }
    );
    assert.equal(r.status, 201);
  }

  // 21st pack rejected with 403 QUOTA_EXCEEDED
  const overQuota = await packsApi.POST(
    makeReq('https://openvoxel.space.fast/api/packs', {
      method: 'POST', token: tokenA,
      body: { kind: 'resource_pack', name: 'Pack 21', payload: { tiles: { DIRT: makeSolidTile('#885533') } } }
    }),
    { env: mock.env }
  );
  assert.equal(overQuota.status, 403);
  const oqJson = await overQuota.json();
  assert.equal(oqJson.code, 'QUOTA_EXCEEDED');
});

// -----------------------------------------------------------------------------
// 7. Strict CORS, CSRF Origin/Sec-Fetch-Site, Security Headers & Safe 500
// -----------------------------------------------------------------------------
await runTest('Strict CORS allowlist, CSRF origin rejection, security headers, and generic 500 error', async () => {
  const mock = createMockEnv({ withStorage: true });
  const token = 'tok_cors_1234567890abcdef';
  mock.seedUser('usr_c', 'CorsUser', token);

  // Allowed origin gets CORS + security headers
  const okOpt = await packsApi.OPTIONS(makeReq('https://openvoxel.space.fast/api/packs', { method: 'OPTIONS', origin: 'http://127.0.0.1:8080' }));
  assert.equal(okOpt.status, 204);
  assert.equal(okOpt.headers.get('Access-Control-Allow-Origin'), 'http://127.0.0.1:8080');
  assert.equal(okOpt.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(okOpt.headers.get('X-Frame-Options'), 'DENY');
  assert.equal(okOpt.headers.get('Referrer-Policy'), 'strict-origin-when-cross-origin');

  // Evil origin gets NO ACAO on GET and 403 on POST/DELETE
  const evilGet = await packsApi.GET(makeReq('https://openvoxel.space.fast/api/packs', { origin: 'https://evil.attacker' }), { env: mock.env });
  assert.equal(evilGet.headers.get('Access-Control-Allow-Origin'), null);

  const evilPost = await packsApi.POST(
    makeReq('https://openvoxel.space.fast/api/packs', {
      method: 'POST', token, origin: 'https://evil.attacker',
      body: { kind: 'resource_pack', name: 'Evil', payload: { tiles: { STONE: makeSolidTile('#111111') } } }
    }),
    { env: mock.env }
  );
  assert.equal(evilPost.status, 403);

  // Cross-site Sec-Fetch-Site without Origin rejected on DELETE
  const csrfDel = await packsApi.DELETE(
    makeReq('https://openvoxel.space.fast/api/packs?id=pk_rp_12345678', {
      method: 'DELETE', token, origin: null,
      headers: { 'Sec-Fetch-Site': 'cross-site' }
    }),
    { env: mock.env }
  );
  assert.equal(csrfDel.status, 403);

  // Generic 500 error never leaks raw internal DB error string
  const brokenMock = createMockEnv({ withStorage: false, throwOnSelect: true });
  const errRes = await packsApi.GET(makeReq('https://openvoxel.space.fast/api/packs'), { env: brokenMock.env });
  assert.equal(errRes.status, 500);
  const errJson = await errRes.json();
  assert.equal(errJson.error, 'Internal server error');
  assert.ok(!JSON.stringify(errJson).includes('SUPER_SECRET_MYSQL_DSN'));
});

// -----------------------------------------------------------------------------
// 8. Client src/packs.js: Starter Packs, 16x16 Atlas Hot-Swap, Lossless Reset & XSS Escaping
// -----------------------------------------------------------------------------
await runTest('Client MC.Packs hot-swaps 16x16 atlas, re-uploads WebGL, persists to localStorage, and resets losslessly', async () => {
  const packsCode = fs.readFileSync(path.join(ROOT, 'src', 'packs.js'), 'utf8');

  // Build deterministic mock 256-layer 16x16 RGBA atlas
  const LAYERS = 256;
  const LAYER_BYTES = 16 * 16 * 4;
  const atlasBuf = new Uint8Array(LAYERS * LAYER_BYTES);
  for (let i = 0; i < atlasBuf.length; i++) {
    atlasBuf[i] = (i * 37 + 13) & 255;
  }
  const pristineCopy = new Uint8Array(atlasBuf);

  const storageMap = new Map();
  const mockLocalStorage = {
    getItem(k) { return storageMap.has(k) ? storageMap.get(k) : null; },
    setItem(k, v) { storageMap.set(k, String(v)); },
    removeItem(k) { storageMap.delete(k); }
  };

  let texSubImageCalls = 0;
  let mipmapCalls = 0;
  const mockGame = {
    renderer: {
      texArray: { id: 'mock_tex_array' },
      gl: {
        TEXTURE_2D_ARRAY: 35866,
        RGBA: 6408,
        UNSIGNED_BYTE: 5121,
        UNPACK_FLIP_Y_WEBGL: 37440,
        UNPACK_ALIGNMENT: 3317,
        bindTexture() {},
        pixelStorei() {},
        texSubImage3D() { texSubImageCalls++; },
        generateMipmap() { mipmapCalls++; }
      }
    }
  };

  const sandbox = {
    window: {},
    localStorage: mockLocalStorage,
    Uint8Array,
    Uint8ClampedArray,
    Array,
    Object,
    Number,
    String,
    Boolean,
    Math,
    JSON,
    Error,
    Promise,
    Buffer,
    console
  };
  sandbox.window = sandbox;
  sandbox.MC = {
    TEX: { GRASS_TOP: 0, GRASS_SIDE: 1, DIRT: 2, STONE: 3, COBBLESTONE: 4, OAK_PLANKS: 17 },
    Textures: {
      TEX_SIZE: 16,
      TEX_COUNT: LAYERS,
      LAYER_COUNT: LAYERS,
      getAtlasPixels: () => atlasBuf
    }
  };

  vm.createContext(sandbox);
  vm.runInContext(packsCode, sandbox);

  const Packs = sandbox.MC.Packs;
  assert.ok(Packs, 'MC.Packs should be exported');

  // 3 built-in starter packs ready out of the box
  const builtins = Packs.getBuiltinPacks();
  assert.equal(builtins.length, 3);
  assert.deepEqual(Array.from(builtins.map((p) => p.name)), ['Classic Crisp', 'Warm Faithful', 'High Contrast']);

  // Apply custom 16x16 pack
  const customPack = {
    id: 'pk_rp_custom_test',
    name: 'Ruby Stone Pack',
    version: '1.0.0',
    payload: {
      tiles: {
        STONE: makeSolidTile('#ff2244')
      }
    }
  };
  const applied = Packs.applyResourcePack(customPack, mockGame);
  assert.equal(applied.ok, true);
  assert.equal(applied.uploadedToGpu, true);
  assert.equal(texSubImageCalls, 1);
  assert.equal(mipmapCalls, 1);
  assert.equal(Packs.getActivePackId(), 'pk_rp_custom_test');
  assert.equal(mockLocalStorage.getItem('openvoxel_active_pack_id'), 'pk_rp_custom_test');

  // Verify STONE layer (index 3) exact RGBA pixels were updated to #ff2244ff
  const stoneOff = 3 * LAYER_BYTES;
  assert.equal(atlasBuf[stoneOff], 0xff);
  assert.equal(atlasBuf[stoneOff + 1], 0x22);
  assert.equal(atlasBuf[stoneOff + 2], 0x44);
  assert.equal(atlasBuf[stoneOff + 3], 0xff);
  // Verify unrelated DIRT layer (index 2) stayed intact
  assert.equal(atlasBuf[2 * LAYER_BYTES], pristineCopy[2 * LAYER_BYTES]);

  // Switch to built-in pack -> restores STONE baseline before applying Warm Faithful
  const appliedBuiltin = Packs.applyResourcePack(builtins[1], mockGame);
  assert.equal(appliedBuiltin.ok, true);
  assert.equal(Packs.getActivePackId(), 'builtin_warm_faithful');
  assert.equal(texSubImageCalls, 2);

  // Lossless reset restores EVERY SINGLE BYTE of the original atlas
  const resetRes = Packs.resetResourcePack(mockGame);
  assert.equal(resetRes.ok, true);
  assert.equal(resetRes.restored, true);
  assert.equal(Packs.getActivePackId(), null);
  assert.equal(mockLocalStorage.getItem('openvoxel_active_pack_id'), null);
  assert.equal(Buffer.compare(Buffer.from(atlasBuf), Buffer.from(pristineCopy)), 0, 'Atlas must be byte-for-byte identical after reset');

  // Client-side validation strictly rejects SVG & oversized tiles
  assert.throws(() => Packs.applyResourcePack({
    id: 'bad_svg',
    payload: { tiles: { STONE: 'data:image/svg+xml;base64,PHN2Zy8+' } }
  }, mockGame), /forbidden active content|strict data:image\/png/i);

  assert.throws(() => Packs.applyResourcePack({
    id: 'bad_png_size',
    payload: { tiles: { STONE: makePngDataUri(64, 64) } }
  }, mockGame), /16x16/i);

  // Schematic <-> Blueprint conversion round-trip
  const starterSchem = Packs.getBuiltinSchematics()[0];
  const bp = Packs.schematicToBlueprint(starterSchem);
  assert.equal(bp.version, 1);
  assert.deepEqual(Array.from(bp.size), [5, 8, 5]);
  const roundTrip = Packs.blueprintToSchematic(bp);
  assert.deepEqual(Array.from(roundTrip.size), [5, 8, 5]);
  assert.equal(roundTrip.voxels.length, starterSchem.payload.voxels.length);

  // Persist & restore saved pack from localStorage
  Packs.applyResourcePack(builtins[2], mockGame);
  assert.equal(mockLocalStorage.getItem('openvoxel_active_pack_id'), 'builtin_high_contrast');
  const restored = Packs.restoreSavedPack(mockGame);
  assert.equal(restored.ok, true);
  assert.equal(restored.id, 'builtin_high_contrast');
  Packs.resetResourcePack(mockGame);

  // UI XSS Escaping & Preview Color Sanitization
  const xssItem = {
    id: 'pk_rp_xss"><script>alert(1)</script>',
    kind: 'resource_pack',
    name: '<img src=x onerror=alert(1)>Evil Pack',
    version: '1.0"><svg onload=alert(1)>',
    authorName: '<script>steal()</script>',
    description: 'Desc with "quotes" & <iframe src="javascript:alert(1)">',
    parentId: 'parent"><script>x()</script>',
    previewColors: ['#5ea83c', '#ff0000;background:url(javascript:alert(1))', 'expression(alert(1))'],
    tileCount: 4,
    likes: 1,
    downloads: 2,
    remixCount: 0
  };
  const cardHtml = Packs.renderPackCardHtml(xssItem, { isActive: false, canDelete: true });
  assert.ok(!cardHtml.includes('<script>'), 'Must escape <script> tags');
  assert.ok(!cardHtml.includes('<img '), 'Must escape <img> tags');
  assert.ok(!cardHtml.includes('<svg'), 'Must escape <svg> tags');
  assert.ok(!cardHtml.includes('<iframe'), 'Must escape <iframe> tags');
  assert.ok(!cardHtml.includes('background:url('), 'Must sanitize malicious CSS color values');
  assert.ok(!cardHtml.includes('expression('), 'Must strip CSS expressions');
  assert.ok(cardHtml.includes('&lt;img src=x onerror=alert(1)&gt;Evil Pack'));
  assert.ok(cardHtml.includes('&lt;iframe src=&quot;javascript:alert(1)&quot;&gt;'));
  assert.ok(cardHtml.includes('background:#5ea83c;'));
  assert.ok(cardHtml.includes('background:#8b8b8b;'), 'Invalid preview colors must fall back to #8b8b8b');
});

// -----------------------------------------------------------------------------
// 9. Tile Formats (2D 16x16 + Indexed Palette + Transparency), Sorting & 413 Cap
// -----------------------------------------------------------------------------
await runTest('Supports 2D 16x16 & indexed tile formats, sort=newest|popular|downloads, and 413 payload cap', async () => {
  const mock = createMockEnv({ withStorage: true });
  const token = 'tok_sort_1234567890abcdef';
  mock.seedUser('usr_sort', 'SortTester', token);

  const grid2D = Array.from({ length: 16 }, () => new Array(16).fill(null));
  grid2D[0][0] = '#aabbccdd';

  const indexedTile = {
    palette: [null, '#112233', '#445566ff'],
    pixels: Array.from({ length: 256 }, (_, i) => i % 3)
  };

  const p1 = await (await packsApi.POST(
    makeReq('https://openvoxel.space.fast/api/packs', {
      method: 'POST', token,
      body: {
        kind: 'resource_pack', name: 'Pack Alpha',
        payload: { tiles: { GLASS: grid2D, BRICKS: indexedTile } }
      }
    }),
    { env: mock.env }
  )).json();
  assert.equal(p1.ok, true);

  const p2 = await (await packsApi.POST(
    makeReq('https://openvoxel.space.fast/api/packs', {
      method: 'POST', token,
      body: {
        kind: 'resource_pack', name: 'Pack Beta',
        payload: { tiles: { STONE: makeSolidTile('#999999') } }
      }
    }),
    { env: mock.env }
  )).json();
  assert.equal(p2.ok, true);

  // Like p1 once, download p2 twice
  await packsApi.POST(
    makeReq('https://openvoxel.space.fast/api/packs', { method: 'POST', token, body: { action: 'like', id: p1.pack.id } }),
    { env: mock.env }
  );
  await packsApi.GET(makeReq(`https://openvoxel.space.fast/api/packs?id=${p2.pack.id}`), { env: mock.env });
  await packsApi.GET(makeReq(`https://openvoxel.space.fast/api/packs?id=${p2.pack.id}`), { env: mock.env });

  const byPopular = await (await packsApi.GET(makeReq('https://openvoxel.space.fast/api/packs?kind=resource_pack&sort=popular'), { env: mock.env })).json();
  assert.equal(byPopular.items[0].id, p1.pack.id);

  const byDownloads = await (await packsApi.GET(makeReq('https://openvoxel.space.fast/api/packs?kind=resource_pack&sort=downloads'), { env: mock.env })).json();
  assert.equal(byDownloads.items[0].id, p2.pack.id);

  // Oversized Content-Length rejected with 413
  const bigRes = await packsApi.POST(
    makeReq('https://openvoxel.space.fast/api/packs', {
      method: 'POST', token,
      headers: { 'Content-Length': String(6 * 1024 * 1024) },
      body: { kind: 'resource_pack', name: 'Huge' }
    }),
    { env: mock.env }
  );
  assert.equal(bigRes.status, 413);
});

console.log(`\nResults: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
