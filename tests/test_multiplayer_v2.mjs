#!/usr/bin/env node
/**
 * OpenVoxel Multiplayer V2 Comprehensive Test Suite
 *
 * Covers:
 *  1. 100% Bit-for-Bit Deterministic Worldgen (numeric & string seeds, all modes,
 *     opposite chunk generation orders, world.getWorldFingerprint()).
 *  2. Full Server-Authoritative Room Lifecycle (create + initialBlocks, 1-RTT join,
 *     bidirectional sync of blocks & chat, host leave while guest stays -> host migration
 *     with immutable owner_user_id, guest edits while host away, owner sees room in
 *     GET /api/rooms with isOwner:true & rejoins with guest's edits + 0 duplicate rows,
 *     multiple leave/rejoin cycles, owner close -> guest receives room_closed + 410 join).
 *  3. Privacy enforcement (public, friends, private, mutual friend, invited player, owner).
 *  4. Realms canonical seed/mode preservation & zero-lockout leave/rejoin.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

import { createSqliteD1 } from './_sqlite_d1_shim.mjs';
import * as authApi from '../functions/api/auth.js';
import * as profileApi from '../functions/api/profile.js';
import * as presenceApi from '../functions/api/presence.js';
import * as roomsApi from '../functions/api/rooms.js';
import * as roomCodeApi from '../functions/api/rooms/[code].js';
import * as realmsApi from '../functions/api/realms.js';
import * as realmIdApi from '../functions/api/realms/[id].js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  PASS  ${name}`);
    passed++;
  } catch (err) {
    console.error(`  FAIL  ${name}`);
    console.error(`        ${err && err.stack ? err.stack : err}`);
    failed++;
  }
}

function makeReq(urlPath, { method = 'GET', token = null, body = null, origin = 'https://openvoxel.space.fast' } = {}) {
  const headers = new Headers();
  if (origin) headers.set('Origin', origin);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  let bodyStr;
  if (body !== null && method !== 'GET' && method !== 'HEAD') {
    headers.set('Content-Type', 'application/json');
    bodyStr = typeof body === 'string' ? body : JSON.stringify(body);
  }
  return new Request(`https://openvoxel.space.fast${urlPath}`, {
    method,
    headers,
    body: bodyStr
  });
}

async function registerUser(db, username, password = 'Password123!') {
  const ctx = { env: { DB: db } };
  const res = await authApi.POST(makeReq('/api/auth', {
    method: 'POST',
    body: { action: 'register', username, password, displayName: username }
  }), ctx);
  const data = await res.json();
  assert.equal(res.status, 201, `register ${username} failed: ${JSON.stringify(data)}`);
  return { user: data.user, token: data.token };
}

function loadWorldRuntime() {
  const sandbox = {
    console,
    Math,
    Date,
    Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array,
    Int32Array, Uint32Array, Float32Array, Float64Array, ArrayBuffer, DataView,
    Map, Set, WeakMap, WeakSet, Promise, JSON, Number, String, Boolean, Array, Object,
    RegExp, Error, TypeError, RangeError, isFinite, isNaN, parseInt, parseFloat,
    performance: { now: () => Date.now() }
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.MC = {};
  vm.createContext(sandbox);

  const files = [
    'src/registry.js',
    'src/world_modes.js',
    'src/noise.js',
    'src/worldgen.js',
    'src/worldgen_polish.js',
    'src/lighting.js',
    'src/fluids.js',
    'src/world.js'
  ];
  for (const rel of files) {
    const code = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    vm.runInContext(code, sandbox, { filename: rel });
  }
  return sandbox.MC;
}

console.log('\nOpenVoxel Multiplayer V2 Comprehensive Test Suite\n');

// =========================================================================
// 1. 100% Bit-for-Bit Deterministic World Generation
// =========================================================================
await test('1. MC.Noise.normalizeSeed preserves exact signed 32-bit ints & deterministically hashes strings', async () => {
  const MC = loadWorldRuntime();
  assert.equal(typeof MC.Noise.normalizeSeed, 'function');

  // Numeric seeds (number or integer string) MUST produce identical signed 32-bit int
  assert.equal(MC.Noise.normalizeSeed(1516893442), 1516893442 | 0);
  assert.equal(MC.Noise.normalizeSeed('1516893442'), 1516893442 | 0);
  assert.equal(MC.Noise.normalizeSeed(-42), -42);
  assert.equal(MC.Noise.normalizeSeed('-42'), -42);
  assert.equal(MC.Noise.normalizeSeed(0), 0);
  assert.equal(MC.Noise.normalizeSeed('0'), 0);
  assert.equal(MC.Noise.normalizeSeed('  12345  '), 12345);

  // Non-numeric strings hash deterministically to a 32-bit signed int
  const h1 = MC.Noise.normalizeSeed('hello-world');
  const h2 = MC.Noise.normalizeSeed('hello-world');
  assert.equal(h1, h2);
  assert.equal(h1, h1 | 0);
  assert.notEqual(h1, MC.Noise.normalizeSeed('hello-world-2'));

  // stringToSeed alias matches normalizeSeed
  assert.equal(MC.Noise.stringToSeed('1516893442'), MC.Noise.normalizeSeed(1516893442));
  assert.equal(MC.Noise.stringToSeed('hello-world'), h1);
});

await test('2. Bit-for-bit identical terrain across numeric/string seeds, modes & opposite chunk orders', async () => {
  const MC = loadWorldRuntime();
  const cases = [
    { seedA: 1516893442, seedB: '1516893442', worldMode: 'default' },
    { seedA: -42, seedB: '-42', worldMode: 'survival' },
    { seedA: 0, seedB: '0', worldMode: 'creative' },
    { seedA: 'hello-world', seedB: 'hello-world', worldMode: 'superflat' },
    { seedA: 987654321, seedB: '987654321', worldMode: 'amplified' }
  ];

  const orderA = [[0, 0], [1, 0], [-1, 0], [0, 1]];
  const orderB = [[0, 1], [-1, 0], [1, 0], [0, 0]];

  for (const tc of cases) {
    const wA = new MC.World(tc.seedA, { worldMode: tc.worldMode });
    const wB = new MC.World(tc.seedB, { worldMode: tc.worldMode });

    assert.equal(wA.seed, wB.seed, `seed mismatch for ${JSON.stringify(tc)}`);
    assert.equal(wA.worldMode, wB.worldMode, `worldMode mismatch for ${JSON.stringify(tc)}`);

    for (const [cx, cz] of orderA) wA._ensureChunkGenerated(cx, cz);
    for (const [cx, cz] of orderB) wB._ensureChunkGenerated(cx, cz);

    // Compare EVERY single block in all 4 chunks!
    let checked = 0;
    for (const [cx, cz] of orderA) {
      const cA = wA.getChunk(cx, cz);
      const cB = wB.getChunk(cx, cz);
      assert.ok(cA && cB, `chunks must exist for (${cx},${cz})`);
      assert.equal(cA.blocks.length, cB.blocks.length);
      for (let i = 0; i < cA.blocks.length; i++) {
        if (cA.blocks[i] !== cB.blocks[i]) {
          assert.fail(`Block mismatch in mode=${tc.worldMode} seed=${tc.seedA} chunk=(${cx},${cz}) idx=${i}: ${cA.blocks[i]} !== ${cB.blocks[i]}`);
        }
        checked++;
      }
    }
    assert.ok(checked > 100000, 'should verify all blocks across 4 chunks');

    const fpA = wA.getWorldFingerprint('overworld');
    const fpB = wB.getWorldFingerprint('overworld');
    assert.ok(fpA && fpA.length > 8, 'worldFingerprint must be non-empty');
    assert.equal(fpA, fpB, `worldFingerprint must match for ${JSON.stringify(tc)}`);
  }

  // Different modes with the SAME seed must produce DIFFERENT fingerprints
  const wDef = new MC.World(1516893442, { worldMode: 'default' });
  const wFlat = new MC.World(1516893442, { worldMode: 'superflat' });
  const wAmp = new MC.World(1516893442, { worldMode: 'amplified' });
  assert.notEqual(wDef.getWorldFingerprint(), wFlat.getWorldFingerprint());
  assert.notEqual(wDef.getWorldFingerprint(), wAmp.getWorldFingerprint());
});

// =========================================================================
// 2. Full Server-Authoritative Room Lifecycle (Leave / Migrate / Rejoin / Close)
// =========================================================================
await test('3. Server-authoritative room lifecycle: initialBlocks, sync, host leave/migrate, guest edits, owner rejoin, zero dupes, close', async () => {
  const db = createSqliteD1();
  const ctx = { env: { DB: db } };

  const host = await registerUser(db, 'HostAlice');
  const guest = await registerUser(db, 'GuestBob');

  // 1) Host creates room with initial modified blocks (existing local world)
  const initialBlocks = [
    { dim: 'overworld', x: 10, y: 70, z: 12, id: 41 }, // Gold Block
    { dim: 'overworld', x: 11, y: 70, z: 12, id: 57 }  // Diamond Block
  ];
  const createRes = await roomsApi.POST(makeReq('/api/rooms', {
    method: 'POST',
    token: host.token,
    body: {
      worldName: 'Alice Kingdom',
      seedInt: 1516893442,
      worldMode: 'amplified',
      gameMode: 'survival',
      dimension: 'overworld',
      visibility: 'public',
      spawn: { x: 8.5, y: 75, z: 8.5 },
      worldFingerprint: 'fp_amplified_1516893442',
      worldOptions: { worldType: 'amplified', structures: true },
      initialBlocks
    }
  }), ctx);
  const created = await createRes.json();
  assert.equal(createRes.status, 201, `create failed: ${JSON.stringify(created)}`);
  assert.equal(created.ok, true);
  assert.equal(created.seedInt, 1516893442);
  assert.equal(created.worldMode, 'amplified');
  assert.equal(created.gameMode, 'survival');
  assert.equal(created.isOwner, true);
  assert.equal(created.isHost, true);
  assert.equal(created.blocks.length, 2);

  const code = created.code;
  const hostPlayerId = created.playerId;
  const hostToken = created.roomToken;

  // 2) Guest joins in 1 RTT and receives canonical metadata + ALL initialBlocks
  const joinRes = await roomCodeApi.POST(makeReq(`/api/rooms/${code}`, {
    method: 'POST',
    token: guest.token,
    body: { action: 'join', name: 'GuestBob' }
  }), { ...ctx, params: { code } });
  const joined = await joinRes.json();
  assert.equal(joinRes.status, 200, `join failed: ${JSON.stringify(joined)}`);
  assert.equal(joined.room.seedInt, 1516893442);
  assert.equal(joined.room.worldMode, 'amplified');
  assert.equal(joined.room.gameMode, 'survival');
  assert.equal(joined.room.worldFingerprint, 'fp_amplified_1516893442');
  assert.equal(joined.room.spawn.x, 8.5);
  assert.equal(joined.isOwner, false);
  assert.equal(joined.isHost, false);
  assert.equal(joined.blocks.length, 2);
  assert.equal(joined.players.length, 2);

  const guestPlayerId = joined.playerId;
  const guestToken = joined.roomToken;
  let guestSeq = joined.seq;
  let hostSeq = created.seq;

  // 3) Host & Guest exchange block edits & chat via unified sync
  const hSync1 = await (await roomCodeApi.POST(makeReq(`/api/rooms/${code}`, {
    method: 'POST',
    token: host.token,
    body: {
      action: 'sync',
      playerId: hostPlayerId,
      roomToken: hostToken,
      sinceSeq: hostSeq,
      state: { x: 12, y: 72, z: 14, yaw: 1.2, pitch: 0.1 },
      blockEdits: [{ dim: 'overworld', x: 15, y: 71, z: 15, id: 42 }],
      events: [{ type: 'chat', payload: { text: 'Welcome Bob!' } }]
    }
  }), { ...ctx, params: { code } })).json();
  assert.equal(hSync1.ok, true);
  hostSeq = hSync1.seq;

  const gSync1 = await (await roomCodeApi.POST(makeReq(`/api/rooms/${code}`, {
    method: 'POST',
    token: guest.token,
    body: {
      action: 'sync',
      playerId: guestPlayerId,
      roomToken: guestToken,
      sinceSeq: guestSeq,
      state: { x: 13, y: 72, z: 14, yaw: -0.5, pitch: 0 },
      blockEdits: [{ dim: 'overworld', x: 16, y: 71, z: 16, id: 133 }],
      events: [{ type: 'chat', payload: { text: 'Thanks Alice!' } }]
    }
  }), { ...ctx, params: { code } })).json();
  assert.equal(gSync1.ok, true);
  assert.ok(gSync1.blockEdits.some((b) => b.x === 15 && b.y === 71 && b.z === 15 && b.id === 42), 'Guest must see Host block edit');
  assert.ok(gSync1.events.some((e) => e.type === 'chat' && e.payload.text === 'Welcome Bob!'), 'Guest must see Host chat');
  guestSeq = gSync1.seq;

  // 4) HOST LEAVES WHILE GUEST STAYS!
  const leaveRes = await roomCodeApi.POST(makeReq(`/api/rooms/${code}`, {
    method: 'POST',
    token: host.token,
    body: { action: 'leave', playerId: hostPlayerId, roomToken: hostToken }
  }), { ...ctx, params: { code } });
  const left = await leaveRes.json();
  assert.equal(leaveRes.status, 200);
  assert.equal(left.closed, false, 'Host leaving MUST NOT close room!');
  assert.equal(left.newHostId, guestPlayerId, 'Host must migrate immediately to remaining guest');

  // Verify room is STILL open, host migrated to Guest, owner_user_id is STILL Host!
  const gSyncWhileAlone = await (await roomCodeApi.POST(makeReq(`/api/rooms/${code}`, {
    method: 'POST',
    token: guest.token,
    body: {
      action: 'sync',
      playerId: guestPlayerId,
      roomToken: guestToken,
      sinceSeq: guestSeq,
      state: { x: 20, y: 72, z: 20 },
      // Guest places a 3rd block while Host is completely gone!
      blockEdits: [{ dim: 'overworld', x: 20, y: 71, z: 20, id: 89 }] // Glowstone
    }
  }), { ...ctx, params: { code } })).json();
  assert.equal(gSyncWhileAlone.ok, true);
  assert.equal(Boolean(gSyncWhileAlone.closed), false);
  assert.equal(gSyncWhileAlone.room.status, 'open');
  assert.equal(gSyncWhileAlone.isHost, true, 'Guest must auto-become active host when Host leaves');
  assert.equal(gSyncWhileAlone.isOwner, false, 'Owner remains original creator');
  assert.equal(gSyncWhileAlone.room.ownerUserId, host.user.id);
  guestSeq = gSyncWhileAlone.seq;

  // 5) Host lists rooms -> MUST see their own open room with isOwner: true
  const listRes = await roomsApi.GET(makeReq('/api/rooms', { token: host.token }), ctx);
  const listed = await listRes.json();
  const ownRoom = listed.rooms.find((r) => r.code === code);
  assert.ok(ownRoom, 'Owner MUST see their active room in GET /api/rooms');
  assert.equal(ownRoom.isOwner, true);
  assert.equal(ownRoom.playerCount, 1);

  // 6) Host rejoins! (Zero lockout, receives Guest's Glowstone block, zero duplicate player rows)
  const rejoinRes = await roomCodeApi.POST(makeReq(`/api/rooms/${code}`, {
    method: 'POST',
    token: host.token,
    body: { action: 'join', name: 'HostAlice' }
  }), { ...ctx, params: { code } });
  const rejoined = await rejoinRes.json();
  assert.equal(rejoinRes.status, 200, `Host rejoin failed: ${JSON.stringify(rejoined)}`);
  assert.equal(rejoined.ok, true);
  assert.equal(rejoined.isOwner, true);
  assert.equal(rejoined.isHost, true, 'Owner reclaims active host on rejoin');
  assert.equal(rejoined.room.seedInt, 1516893442);
  assert.equal(rejoined.room.worldFingerprint, 'fp_amplified_1516893442');
  assert.equal(rejoined.players.length, 2, 'Exactly 2 players (no duplicate row for Host)');
  assert.ok(rejoined.blocks.some((b) => b.x === 20 && b.y === 71 && b.z === 20 && b.id === 89), 'Rejoined Host must see block Guest placed while Host was gone');

  // 7) Multiple rapid leave/rejoin cycles -> still zero duplicate player rows
  let latestHostPid = rejoined.playerId;
  let latestHostTok = rejoined.roomToken;
  for (let i = 0; i < 3; i++) {
    await roomCodeApi.POST(makeReq(`/api/rooms/${code}`, {
      method: 'POST',
      token: host.token,
      body: { action: 'leave', playerId: latestHostPid, roomToken: latestHostTok }
    }), { ...ctx, params: { code } });
    const rj = await (await roomCodeApi.POST(makeReq(`/api/rooms/${code}`, {
      method: 'POST',
      token: host.token,
      body: { action: 'join', name: 'HostAlice' }
    }), { ...ctx, params: { code } })).json();
    assert.equal(rj.ok, true);
    assert.equal(rj.players.length, 2, `cycle ${i}: must never duplicate player rows`);
    latestHostPid = rj.playerId;
    latestHostTok = rj.roomToken;
  }

  // 8) Owner explicitly closes the room -> Guest gets closed:true + room_closed on next sync; join returns 410
  const closeRes = await roomCodeApi.POST(makeReq(`/api/rooms/${code}`, {
    method: 'POST',
    token: host.token,
    body: { action: 'close', playerId: latestHostPid, roomToken: latestHostTok }
  }), { ...ctx, params: { code } });
  const closed = await closeRes.json();
  assert.equal(closeRes.status, 200);
  assert.equal(closed.closed, true);

  const gSyncAfterClose = await (await roomCodeApi.POST(makeReq(`/api/rooms/${code}`, {
    method: 'POST',
    token: guest.token,
    body: { action: 'sync', playerId: guestPlayerId, roomToken: guestToken, sinceSeq: guestSeq }
  }), { ...ctx, params: { code } })).json();
  assert.equal(gSyncAfterClose.closed, true);
  assert.ok(gSyncAfterClose.events.some((e) => e.type === 'room_closed'), 'Guest must receive room_closed event');

  const joinClosedRes = await roomCodeApi.POST(makeReq(`/api/rooms/${code}`, {
    method: 'POST',
    token: guest.token,
    body: { action: 'join', name: 'GuestBob' }
  }), { ...ctx, params: { code } });
  assert.equal(joinClosedRes.status, 410, 'Joining closed room must return 410');
  const joinClosedBody = await joinClosedRes.json();
  assert.match(joinClosedBody.error, /closed by the host/i);

  db.close();
});

// =========================================================================
// 3. Privacy Enforcement (public, friends, private + owner visibility when empty)
// =========================================================================
await test('4. Privacy enforcement: public, friends (403 non-friend / 200 mutual / 200 invited / 200 owner), private', async () => {
  const db = createSqliteD1();
  const ctx = { env: { DB: db } };

  const owner = await registerUser(db, 'OwnerEve');
  const friend = await registerUser(db, 'FriendFrank');
  const invited = await registerUser(db, 'InvitedGrace');
  const stranger = await registerUser(db, 'StrangerMallory');

  // Make OwnerEve and FriendFrank accepted mutual friends
  const rAdd = await profileApi.POST(makeReq('/api/profile', {
    method: 'POST',
    token: owner.token,
    body: { action: 'add_friend', username: 'FriendFrank' }
  }), ctx);
  assert.equal(rAdd.status, 200);
  const rAcc = await profileApi.POST(makeReq('/api/profile', {
    method: 'POST',
    token: friend.token,
    body: { action: 'accept_friend', friendId: owner.user.id }
  }), ctx);
  assert.equal(rAcc.status, 200);

  // Create a FRIENDS-only room
  const fCreated = await (await roomsApi.POST(makeReq('/api/rooms', {
    method: 'POST',
    token: owner.token,
    body: { worldName: 'Friends Hangout', seedInt: 4242, visibility: 'friends' }
  }), ctx)).json();
  const fCode = fCreated.code;

  // Stranger does NOT see it in directory & gets 403 on join
  const strangerDir = await (await roomsApi.GET(makeReq('/api/rooms', { token: stranger.token }), ctx)).json();
  assert.ok(!strangerDir.rooms.some((r) => r.code === fCode), 'Stranger must not see friends room');
  const strangerJoin = await roomCodeApi.POST(makeReq(`/api/rooms/${fCode}`, {
    method: 'POST',
    token: stranger.token,
    body: { action: 'join', name: 'StrangerMallory' }
  }), { ...ctx, params: { code: fCode } });
  assert.equal(strangerJoin.status, 403, 'Non-friend must get 403 on friends room');

  // Mutual friend sees it tagged isFriendRoom:true & joins 200
  const friendDir = await (await roomsApi.GET(makeReq('/api/rooms', { token: friend.token }), ctx)).json();
  const foundFriendRoom = friendDir.rooms.find((r) => r.code === fCode);
  assert.ok(foundFriendRoom && foundFriendRoom.isFriendRoom === true, 'Mutual friend must see friends room');
  const friendJoin = await roomCodeApi.POST(makeReq(`/api/rooms/${fCode}`, {
    method: 'POST',
    token: friend.token,
    body: { action: 'join', name: 'FriendFrank' }
  }), { ...ctx, params: { code: fCode } });
  assert.equal(friendJoin.status, 200);

  // Owner invites InvitedGrace (direct world invite record in ov_world_invites) -> InvitedGrace can join 200!
  await db.prepare(
    `CREATE TABLE IF NOT EXISTS ov_world_invites (
      id VARCHAR(64) PRIMARY KEY,
      from_user_id VARCHAR(64) NOT NULL,
      to_user_id VARCHAR(64) NOT NULL,
      join_target VARCHAR(32) NOT NULL,
      room_code VARCHAR(32) NOT NULL DEFAULT '',
      status VARCHAR(16) NOT NULL DEFAULT 'pending',
      expires_at BIGINT NOT NULL
    )`
  ).run();
  await db.prepare(
    `INSERT INTO ov_world_invites (id, from_user_id, to_user_id, join_target, room_code, status, expires_at)
     VALUES (?, ?, ?, ?, ?, 'pending', ?)`
  ).bind('inv_grace_1', owner.user.id, invited.user.id, fCode, fCode, Date.now() + 600000).run();
  const invitedJoin = await roomCodeApi.POST(makeReq(`/api/rooms/${fCode}`, {
    method: 'POST',
    token: invited.token,
    body: { action: 'join', name: 'InvitedGrace' }
  }), { ...ctx, params: { code: fCode } });
  assert.equal(invitedJoin.status, 200, 'Invited player must be allowed into friends room');

  // Create a PRIVATE room, then Owner leaves so it's empty -> Owner STILL sees it (isOwner:true) & rejoins; Stranger does NOT see it in GET /api/rooms, but CAN join with exact code
  const pCreated = await (await roomsApi.POST(makeReq('/api/rooms', {
    method: 'POST',
    token: owner.token,
    body: { worldName: 'Secret Vault', seedInt: 7777, visibility: 'private' }
  }), ctx)).json();
  const pCode = pCreated.code;

  await roomCodeApi.POST(makeReq(`/api/rooms/${pCode}`, {
    method: 'POST',
    token: owner.token,
    body: { action: 'leave', playerId: pCreated.playerId, roomToken: pCreated.roomToken }
  }), { ...ctx, params: { code: pCode } });

  const ownerDir = await (await roomsApi.GET(makeReq('/api/rooms', { token: owner.token }), ctx)).json();
  const ownPriv = ownerDir.rooms.find((r) => r.code === pCode);
  assert.ok(ownPriv && ownPriv.isOwner === true, 'Owner must see own empty private room within 15m grace');

  const strangerDir2 = await (await roomsApi.GET(makeReq('/api/rooms', { token: stranger.token }), ctx)).json();
  assert.ok(!strangerDir2.rooms.some((r) => r.code === pCode), 'Private room must stay hidden from directory');

  // Exact code works for private room
  const codeJoin = await roomCodeApi.POST(makeReq(`/api/rooms/${pCode}`, {
    method: 'POST',
    token: stranger.token,
    body: { action: 'join', name: 'StrangerMallory' }
  }), { ...ctx, params: { code: pCode } });
  assert.equal(codeJoin.status, 200, 'Private room must be joinable with exact code');

  // Owner rejoins own private room cleanly
  const ownerRejoin = await roomCodeApi.POST(makeReq(`/api/rooms/${pCode}`, {
    method: 'POST',
    token: owner.token,
    body: { action: 'join', name: 'OwnerEve' }
  }), { ...ctx, params: { code: pCode } });
  assert.equal(ownerRejoin.status, 200);

  db.close();
});

// =========================================================================
// 4. Realms Canonical Seed/Mode & Zero-Lockout Rejoin
// =========================================================================
await test('5. Realms preserve canonical seedInt + worldMode/gameMode and never lock out owner on leave/rejoin', async () => {
  const db = createSqliteD1();
  const ctx = { env: { DB: db } };

  const owner = await registerUser(db, 'RealmOwner');
  const member = await registerUser(db, 'RealmGuest');

  // Create realm with numeric seed 1516893442 and worldMode 'amplified', gameMode 'creative'
  const cRes = await realmsApi.POST(makeReq('/api/realms', {
    method: 'POST',
    token: owner.token,
    body: {
      name: 'Sky Citadel',
      seed: '1516893442',
      worldMode: 'amplified',
      gameMode: 'creative',
      mode: 'creative',
      visibility: 'public'
    }
  }), ctx);
  const cData = await cRes.json();
  assert.equal(cRes.status, 201, `realm create failed: ${JSON.stringify(cData)}`);
  assert.equal(cData.realm.seedInt, 1516893442, 'Realm must preserve exact signed 32-bit numeric seedInt');
  assert.equal(Number(cData.realm.seed), 1516893442);
  assert.equal(cData.realm.worldMode, 'amplified');
  assert.equal(cData.realm.gameMode, 'creative');

  const realmId = cData.realm.id;

  // Owner claims host lease
  const claim1 = await (await realmIdApi.POST(makeReq(`/api/realms/${realmId}`, {
    method: 'POST',
    token: owner.token,
    body: { action: 'claim_host', activeRoomCode: 'RLM123' }
  }), { ...ctx, params: { id: realmId } })).json();
  assert.equal(claim1.ok, true);
  assert.ok(claim1.hostLeaseToken);

  // Member joins realm via invite code while owner is hosting
  const memJoin = await realmsApi.POST(makeReq('/api/realms', {
    method: 'POST',
    token: member.token,
    body: { action: 'join_code', inviteCode: cData.realm.inviteCode }
  }), ctx);
  assert.equal(memJoin.status, 200);

  // Owner simulates browser refresh / re-enter WITHOUT old in-memory lease token:
  // MUST cleanly reclaim host (200), NEVER 409 HOST_ACTIVE lockout!
  const reclaimRes = await realmIdApi.POST(makeReq(`/api/realms/${realmId}`, {
    method: 'POST',
    token: owner.token,
    body: { action: 'claim_host', activeRoomCode: 'RLM123' }
  }), { ...ctx, params: { id: realmId } });
  const reclaim = await reclaimRes.json();
  assert.equal(reclaimRes.status, 200, `Same owner reclaiming host must succeed (not 409): ${JSON.stringify(reclaim)}`);
  assert.equal(reclaim.ok, true);
  assert.equal(reclaim.realm.seedInt, 1516893442);

  // Owner releases host cleanly
  const relRes = await realmIdApi.POST(makeReq(`/api/realms/${realmId}`, {
    method: 'POST',
    token: owner.token,
    body: { action: 'release_host', hostLeaseToken: reclaim.hostLeaseToken }
  }), { ...ctx, params: { id: realmId } });
  assert.equal(relRes.status, 200);

  db.close();
});

console.log(`\nResults: ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
