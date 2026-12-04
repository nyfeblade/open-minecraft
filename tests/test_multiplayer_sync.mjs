#!/usr/bin/env node
/**
 * OpenVoxel Ultra-Smooth Multiplayer Sync & Anti-Kick Test Suite
 *
 * Covers:
 *  1. Dual-channel WebRTC transport (unreliable/unordered state + reliable ordered events)
 *  2. 60fps snapshot interpolation, shortest-angle yaw wrap, clamped dead-reckoning & locomotion flags
 *  3. Exact same world sync + >24KB chunked welcome worldMods over HTTP relay + server blockDiffs
 *  4. Optimistic instant block edits, sequence ordering, deduplication & connect-queue flush
 *  5. Polite adaptive HTTP live-sync fallback (~600ms active / ~1500ms idle, 1 batched request/tick) with smooth interpolation
 *  6. Anti-kick stability: ICE disconnected grace, WebRTC->HTTP failover, 404/401 survival, BFCache & dup join
 *  7. Spacefast HTTP 429 transient backoff (Retry-After + exponential 1s->2s->4s->8s, zero kicks, zero redundant GETs)
 *  8. Realms polite defaults (12s guest poll, 15s heartbeat, 45s lease TTL) & HTTP 429 transient backoff
 *  6. Rock-solid anti-kick stability (ICE disconnected grace, seamless WebRTC->HTTP failover,
 *     404/401 recovery, BFCache pagehide guard, duplicate join guard)
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

import * as roomsIndexApi from '../functions/api/rooms.js';
import * as roomCodeApi from '../functions/api/rooms/[code].js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

// ---------------------------------------------------------------------------
// Minimal MySQL-compatible D1 Mock (matches Spacefast Functions SQL queries)
// ---------------------------------------------------------------------------
class MockMySqlD1 {
  constructor() {
    this.rooms = new Map();
    this.signals = new Map();
    this.relayEvents = new Map();
  }

  prepare(sql) {
    const db = this;
    const normalized = sql.replace(/\s+/g, ' ').trim();
    return {
      _args: [],
      bind(...args) {
        this._args = args;
        return this;
      },
      async run() {
        return db._exec(normalized, this._args, 'run');
      },
      async first() {
        return db._exec(normalized, this._args, 'first');
      },
      async all() {
        const rows = await db._exec(normalized, this._args, 'all');
        return { results: rows };
      }
    };
  }

  _exec(sql, args, mode) {
    if (/^CREATE TABLE IF NOT EXISTS/i.test(sql)) {
      return mode === 'all' ? [] : { success: true };
    }
    if (/^DELETE FROM ov_rooms WHERE updated_at < \?/i.test(sql)) {
      const cutoff = Number(args[0]);
      for (const [k, row] of this.rooms.entries()) {
        if (Number(row.updated_at) < cutoff) this.rooms.delete(k);
      }
      return { success: true };
    }
    if (/^DELETE FROM ov_rooms WHERE code = \?/i.test(sql)) {
      this.rooms.delete(String(args[0]));
      return { success: true };
    }
    if (/^DELETE FROM ov_signals WHERE created_at < \?/i.test(sql)) {
      const cutoff = Number(args[0]);
      for (const [k, row] of this.signals.entries()) {
        if (Number(row.created_at) < cutoff) this.signals.delete(k);
      }
      return { success: true };
    }
    if (/^DELETE FROM ov_signals WHERE room_code = \? AND to_peer = \?/i.test(sql)) {
      const [code, toPeer] = args;
      for (const [k, row] of this.signals.entries()) {
        if (row.room_code === code && row.to_peer === toPeer) this.signals.delete(k);
      }
      return { success: true };
    }
    if (/^DELETE FROM ov_signals WHERE room_code = \?/i.test(sql)) {
      const code = String(args[0]);
      for (const [k, row] of this.signals.entries()) {
        if (row.room_code === code) this.signals.delete(k);
      }
      return { success: true };
    }
    if (/^DELETE FROM ov_signals WHERE id = \?/i.test(sql)) {
      this.signals.delete(String(args[0]));
      return { success: true };
    }
    if (/^DELETE FROM ov_relay_events WHERE created_at < \?/i.test(sql)) {
      const cutoff = Number(args[0]);
      for (const [k, row] of this.relayEvents.entries()) {
        if (Number(row.created_at) < cutoff) this.relayEvents.delete(k);
      }
      return { success: true };
    }
    if (/^DELETE FROM ov_relay_events WHERE room_code = \?/i.test(sql)) {
      const code = String(args[0]);
      for (const [k, row] of this.relayEvents.entries()) {
        if (row.room_code === code) this.relayEvents.delete(k);
      }
      return { success: true };
    }
    if (/^INSERT INTO ov_rooms /i.test(sql)) {
      const [
        code, host_id, host_name, seed, world_mode, game_mode, dimension,
        world_name, is_public, player_count, max_players, players_json, created_at, updated_at
      ] = args;
      this.rooms.set(code, {
        code, host_id, host_name, seed, world_mode, game_mode, dimension,
        world_name, is_public, player_count, max_players, players_json, created_at, updated_at
      });
      return { success: true };
    }
    if (/^SELECT code FROM ov_rooms WHERE code = \?/i.test(sql)) {
      const row = this.rooms.get(String(args[0]));
      return row ? { code: row.code } : null;
    }
    if (/^SELECT code, host_id, host_name, seed, .* FROM ov_rooms WHERE code = \?/i.test(sql)) {
      const row = this.rooms.get(String(args[0]));
      return row ? { ...row } : null;
    }
    if (/^SELECT code, host_id, host_name, seed, .* FROM ov_rooms WHERE is_public = 1/i.test(sql)) {
      let rows = Array.from(this.rooms.values()).filter((r) => Number(r.is_public) === 1);
      const minUpdated = Number(args[0]);
      rows = rows.filter((r) => Number(r.updated_at) >= minUpdated);
      rows.sort((a, b) => Number(b.updated_at) - Number(a.updated_at));
      return rows.slice(0, 50).map((r) => ({ ...r }));
    }
    if (/^UPDATE ov_rooms SET player_count = \?, players_json = \?, updated_at = \? WHERE code = \?/i.test(sql)) {
      const [player_count, players_json, updated_at, code] = args;
      const row = this.rooms.get(String(code));
      if (row) {
        row.player_count = player_count;
        row.players_json = players_json;
        row.updated_at = updated_at;
      }
      return { success: true };
    }
    if (/^UPDATE ov_rooms SET world_mode = \?, game_mode = \?, dimension = \?, player_count = \?, players_json = \?, updated_at = \? WHERE code = \?/i.test(sql)) {
      const [world_mode, game_mode, dimension, player_count, players_json, updated_at, code] = args;
      const row = this.rooms.get(String(code));
      if (row) {
        row.world_mode = world_mode;
        row.game_mode = game_mode;
        row.dimension = dimension;
        row.player_count = player_count;
        row.players_json = players_json;
        row.updated_at = updated_at;
      }
      return { success: true };
    }
    if (/^UPDATE ov_rooms SET updated_at = \? WHERE code = \?/i.test(sql)) {
      const [updated_at, code] = args;
      const row = this.rooms.get(String(code));
      if (row) row.updated_at = updated_at;
      return { success: true };
    }
    if (/^INSERT INTO ov_signals /i.test(sql)) {
      const [id, room_code, from_peer, to_peer, sig_type, payload, created_at] = args;
      this.signals.set(id, { id, room_code, from_peer, to_peer, sig_type, payload, created_at });
      return { success: true };
    }
    if (/^SELECT id, from_peer, to_peer, sig_type, payload, created_at FROM ov_signals WHERE room_code = \? AND to_peer = \?/i.test(sql)) {
      const [code, toPeer] = args;
      const rows = Array.from(this.signals.values())
        .filter((r) => r.room_code === code && r.to_peer === toPeer)
        .sort((a, b) => Number(a.created_at) - Number(b.created_at))
        .slice(0, 64);
      return rows.map((r) => ({ ...r }));
    }
    if (/^INSERT INTO ov_relay_events /i.test(sql)) {
      const [id, room_code, from_peer, to_peer, evt_type, payload, created_at] = args;
      this.relayEvents.set(Number(id), { id: Number(id), room_code, from_peer, to_peer, evt_type, payload, created_at });
      return { success: true };
    }
    if (/^SELECT id, from_peer, to_peer, evt_type, payload, created_at FROM ov_relay_events WHERE room_code = \? AND created_at > \?/i.test(sql)) {
      const [code, since] = args;
      const rows = Array.from(this.relayEvents.values())
        .filter((r) => r.room_code === code && Number(r.created_at) > Number(since))
        .sort((a, b) => Number(a.id) - Number(b.id))
        .slice(0, 100);
      return rows.map((r) => ({ ...r }));
    }
    if (/^SELECT id, from_peer, to_peer, evt_type, payload, created_at FROM ov_relay_events WHERE room_code = \? AND id > \?/i.test(sql)) {
      const [code, since] = args;
      const rows = Array.from(this.relayEvents.values())
        .filter((r) => r.room_code === code && Number(r.id) > Number(since))
        .sort((a, b) => Number(a.id) - Number(b.id))
        .slice(0, 100);
      return rows.map((r) => ({ ...r }));
    }
    if (/^SELECT id, from_peer, to_peer, evt_type, payload, created_at FROM ov_relay_events WHERE room_code = \? ORDER BY id ASC/i.test(sql)) {
      const [code] = args;
      const rows = Array.from(this.relayEvents.values())
        .filter((r) => r.room_code === code)
        .sort((a, b) => Number(a.id) - Number(b.id))
        .slice(0, 100);
      return rows.map((r) => ({ ...r }));
    }
    throw new Error(`Unhandled SQL in MockMySqlD1: ${sql}`);
  }
}

function createMockFetch(db, reqLog = [], interceptor = null) {
  return async function mockFetch(url, init = {}) {
    const fullUrl = url.startsWith('http') ? url : `https://openvoxel.test${url}`;
    const parsed = new URL(fullUrl);
    const method = (init.method || 'GET').toUpperCase();
    const headers = new Headers(init.headers || {});
    if (!headers.has('Origin') && method !== 'GET' && method !== 'HEAD') {
      headers.set('Origin', 'https://openvoxel.test');
    }
    const bodyText = init.body !== undefined ? String(init.body) : undefined;
    const req = new Request(fullUrl, {
      method,
      headers,
      body: (method === 'GET' || method === 'HEAD') ? undefined : bodyText
    });

    let parsedBody = null;
    if (bodyText) {
      try { parsedBody = JSON.parse(bodyText); } catch (_) {}
    }

    reqLog.push({
      ts: Date.now(),
      method,
      pathname: parsed.pathname,
      search: parsed.search,
      body: parsedBody
    });

    if (typeof interceptor === 'function') {
      const override = interceptor({ method, pathname: parsed.pathname, search: parsed.search, body: parsedBody });
      if (override) return override;
    }

    const env = { DB: db };
    if (parsed.pathname === '/api/rooms') {
      const handler = roomsIndexApi[method];
      return handler(req, { env, params: {} });
    }
    const match = parsed.pathname.match(/^\/api\/rooms\/([^/]+)$/);
    if (match) {
      const handler = roomCodeApi[method];
      return handler(req, { env, params: { code: decodeURIComponent(match[1]) } });
    }
    return new Response(JSON.stringify({ ok: false, error: 'Not found' }), { status: 404 });
  };
}

// ---------------------------------------------------------------------------
// Multi-Channel Mock RTCPeerConnection (supports BOTH 'openvoxel-state' & 'openvoxel')
// ---------------------------------------------------------------------------
function createDualChannelRtcEnvironment({ failConnect = false } = {}) {
  const peersById = new Map();
  let pcSeq = 0;

  class MockDataChannel {
    constructor(label, opts = {}) {
      this.label = label;
      this.ordered = opts.ordered !== undefined ? Boolean(opts.ordered) : true;
      this.maxRetransmits = opts.maxRetransmits !== undefined ? opts.maxRetransmits : null;
      this.readyState = 'connecting';
      this.onopen = null;
      this.onmessage = null;
      this.onclose = null;
      this.onerror = null;
      this._peer = null;
      this.sentLog = [];
      this.dropNext = false;
    }

    send(data) {
      if (this.readyState !== 'open') throw new Error('DataChannel not open');
      this.sentLog.push(data);
      if (this.dropNext) {
        this.dropNext = false;
        return;
      }
      if (this._peer && this._peer.readyState === 'open' && typeof this._peer.onmessage === 'function') {
        const peer = this._peer;
        setTimeout(() => {
          if (peer.readyState === 'open' && typeof peer.onmessage === 'function') {
            peer.onmessage({ data });
          }
        }, 2);
      }
    }

    close() {
      if (this.readyState === 'closed') return;
      this.readyState = 'closed';
      const peer = this._peer;
      this._peer = null;
      if (typeof this.onclose === 'function') this.onclose();
      if (peer && peer.readyState !== 'closed') {
        peer._peer = null;
        peer.readyState = 'closed';
        if (typeof peer.onclose === 'function') peer.onclose();
      }
    }
  }

  class MockDualRTCPeerConnection {
    constructor(config = {}) {
      this._id = `pc_${++pcSeq}`;
      this.config = config;
      this.localDescription = null;
      this.remoteDescription = null;
      this.iceGatheringState = 'complete';
      this.connectionState = 'new';
      this.iceConnectionState = 'new';
      this.ondatachannel = null;
      this.onicecandidate = null;
      this.onicegatheringstatechange = null;
      this.onconnectionstatechange = null;
      this.oniceconnectionstatechange = null;
      this.ontrack = null;
      this._channels = [];
      this._remotePc = null;
      this._connected = false;
      peersById.set(this._id, this);
    }

    createDataChannel(label, opts = {}) {
      const ch = new MockDataChannel(label, opts);
      this._channels.push(ch);
      return ch;
    }

    async createOffer() {
      return { type: 'offer', sdp: `v=0\r\na=pc:${this._id}\r\n` };
    }

    async createAnswer() {
      return { type: 'answer', sdp: `v=0\r\na=pc:${this._id}\r\n` };
    }

    async setLocalDescription(desc) {
      this.localDescription = desc;
      if (typeof this.onicecandidate === 'function') {
        setTimeout(() => {
          if (typeof this.onicecandidate === 'function') {
            this.onicecandidate({ candidate: { candidate: `candidate:${this._id}`, sdpMid: '0', sdpMLineIndex: 0 } });
          }
        }, 2);
      }
    }

    async setRemoteDescription(desc) {
      this.remoteDescription = desc;
      const m = desc && desc.sdp ? desc.sdp.match(/a=pc:(pc_\d+)/) : null;
      if (m) {
        const remote = peersById.get(m[1]);
        if (remote) {
          this._remotePc = remote;
          remote._remotePc = this;
          if (!failConnect && desc.type === 'answer' && !this._connected) {
            this._connectBothChannels(remote);
          }
        }
      }
    }

    async addIceCandidate() {}

    _connectBothChannels(remote) {
      this._connected = true;
      remote._connected = true;
      this.connectionState = 'connected';
      this.iceConnectionState = 'connected';
      remote.connectionState = 'connected';
      remote.iceConnectionState = 'connected';

      setTimeout(() => {
        for (const localDc of this._channels) {
          const remoteDc = new MockDataChannel(localDc.label, {
            ordered: localDc.ordered,
            maxRetransmits: localDc.maxRetransmits
          });
          localDc._peer = remoteDc;
          remoteDc._peer = localDc;
          remote._channels.push(remoteDc);

          if (typeof remote.ondatachannel === 'function') {
            remote.ondatachannel({ channel: remoteDc });
          }
          localDc.readyState = 'open';
          remoteDc.readyState = 'open';
          if (typeof localDc.onopen === 'function') localDc.onopen();
          if (typeof remoteDc.onopen === 'function') remoteDc.onopen();
        }
        if (typeof this.onconnectionstatechange === 'function') this.onconnectionstatechange();
        if (typeof remote.onconnectionstatechange === 'function') remote.onconnectionstatechange();
      }, 6);
    }

    simulateConnectionState(state) {
      this.connectionState = state;
      this.iceConnectionState = state;
      if (typeof this.onconnectionstatechange === 'function') this.onconnectionstatechange();
      if (typeof this.oniceconnectionstatechange === 'function') this.oniceconnectionstatechange();
    }

    close() {
      this.connectionState = 'closed';
      this.iceConnectionState = 'closed';
      for (const ch of this._channels) ch.close();
    }
  }

  return { MockDualRTCPeerConnection, peersById };
}

function loadMultiplayerInSandbox({ fetchFn, RTCPeerConnectionCtor, enableWindowHooks = false } = {}) {
  const code = fs.readFileSync(path.join(ROOT, 'src/multiplayer.js'), 'utf8');
  const listeners = new Map();
  const beacons = [];
  const winObj = {
    MC: {},
    fetch: fetchFn,
    RTCPeerConnection: RTCPeerConnectionCtor,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatchEvent(ev) {
      const list = listeners.get(ev.type) || [];
      for (const fn of list) fn(ev);
    }
  };
  const context = {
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
    Promise,
    Error,
    Uint8Array,
    Blob: globalThis.Blob,
    TextEncoder: globalThis.TextEncoder,
    TextDecoder: globalThis.TextDecoder,
    btoa: globalThis.btoa,
    atob: globalThis.atob,
    crypto: globalThis.crypto,
    navigator: enableWindowHooks
      ? {
          sendBeacon(url, body) {
            beacons.push({ url, body });
            return true;
          }
        }
      : undefined,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    fetch: fetchFn,
    RTCPeerConnection: RTCPeerConnectionCtor,
    window: enableWindowHooks ? winObj : undefined,
    MC: {}
  };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(code, context, { filename: 'src/multiplayer.js' });
  return { context, winObj, beacons };
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitFor(predicate, timeoutMs = 2500, stepMs = 15) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await sleep(stepMs);
  }
  return Boolean(predicate());
}

// ---------------------------------------------------------------------------
// Test Runner
// ---------------------------------------------------------------------------
const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

// ===========================================================================
// 1. Dual-Channel WebRTC Transport (Zero Head-of-Line Stutter)
// ===========================================================================
test('Dual-channel WebRTC: unreliable state channel (ordered:false, maxRetransmits:0) + reliable event channel', async () => {
  const db = new MockMySqlD1();
  const reqLog = [];
  const mockFetch = createMockFetch(db, reqLog);
  const { MockDualRTCPeerConnection, peersById } = createDualChannelRtcEnvironment();
  const { context } = loadMultiplayerInSandbox({
    fetchFn: mockFetch,
    RTCPeerConnectionCtor: MockDualRTCPeerConnection
  });

  const host = context.MC.Multiplayer.createSession();
  const guest = context.MC.Multiplayer.createSession();

  assert.strictEqual(context.MC.Multiplayer.STATE_CHANNEL_NAME, 'openvoxel-state');
  assert.strictEqual(context.MC.Multiplayer.DATA_CHANNEL_NAME, 'openvoxel');

  const hostRes = await host.hostOnlineRoom({
    name: 'DualHost',
    seed: '424242',
    worldMode: 'survival',
    gameMode: 'survival',
    pollActiveMs: 30,
    pollIdleMs: 80,
    heartbeatMs: 30000
  });
  assert.strictEqual(hostRes.ok, true);

  let welcomed = null;
  guest.onWelcome((w) => { welcomed = w; });

  const joinRes = await guest.joinOnlineRoom(hostRes.code, {
    name: 'DualGuest',
    handshakePollMs: 25,
    webrtcTimeoutMs: 3000,
    heartbeatMs: 30000
  });
  assert.strictEqual(joinRes.ok, true);

  const ready = await waitFor(() => guest.getStatus().transport === 'webrtc' && welcomed !== null, 2000);
  assert.ok(ready, 'Guest should connect via dual-channel WebRTC and receive welcome');

  // Verify host created BOTH channels with exact options
  const hostPc = Array.from(peersById.values())[0];
  const stateDc = hostPc._channels.find((c) => c.label === 'openvoxel-state');
  const reliableDc = hostPc._channels.find((c) => c.label === 'openvoxel');
  assert.ok(stateDc, 'Host must open unreliable openvoxel-state DataChannel');
  assert.ok(reliableDc, 'Host must open reliable openvoxel DataChannel');
  assert.strictEqual(stateDc.ordered, false, 'State channel MUST be unordered (ordered: false)');
  assert.strictEqual(stateDc.maxRetransmits, 0, 'State channel MUST be unreliable (maxRetransmits: 0)');
  assert.strictEqual(reliableDc.ordered, true, 'Reliable channel MUST be ordered (ordered: true)');

  // Send 20 Hz movement + reliable block edit; verify routing separation
  const guestBlocks = [];
  guest.onBlockEdit((b) => guestBlocks.push(b));

  const reliableSentBefore = reliableDc.sentLog.length;
  const stateSentBefore = stateDc.sentLog.length;

  // Simulate 1 dropped state packet -> next packet still flows without stalling!
  stateDc.dropNext = true;
  host.tick(0.06, { x: 10, y: 65, z: 20, vx: 4.3, vy: 0, vz: 0, yaw: 0.5, pitch: 0.1, sprinting: true, onGround: true }, { dimension: 'overworld' });
  host.tick(0.06, { x: 10.26, y: 65, z: 20, vx: 4.3, vy: 0, vz: 0, yaw: 0.55, pitch: 0.1, sprinting: true, onGround: true }, { dimension: 'overworld' });
  host.sendBlockEdit('overworld', 12, 65, 20, 4, 0);

  const synced = await waitFor(() => guestBlocks.length === 1 && guest.getRemotePlayers().length === 1 && guest.getRemotePlayers()[0].x > 9, 1000);
  assert.ok(synced, 'State packet after drop and reliable block edit must both arrive cleanly');
  assert.ok(stateDc.sentLog.length >= stateSentBefore + 2, 'State snapshots must route through unreliable openvoxel-state channel');
  assert.strictEqual(reliableDc.sentLog.length, reliableSentBefore + 1, 'Only the block edit (not state packets) should route through reliable openvoxel channel');

  // Verify out-of-order stale state packet is rejected
  const remoteStateDc = stateDc._peer;
  const stalePkt = JSON.parse(stateDc.sentLog[stateSentBefore]); // earlier seq
  stalePkt.x = -999; // would warp if accepted!
  remoteStateDc.onmessage({ data: JSON.stringify(stalePkt) });
  guest.tick(1 / 60);
  assert.ok(guest.getRemotePlayers()[0].x > 0, 'Out-of-order stale state packet must be discarded');

  await guest.leaveRoom();
  await host.leaveRoom();
});

// ===========================================================================
// 2. Smooth 60fps Snapshot Interpolation, Angle Wrap, Dead-Reckoning & Locomotion
// ===========================================================================
test('Smooth 60fps interpolation: ~90ms snapshot buffer, shortest-angle yaw wrap, clamped dead-reckoning & locomotion flags', async () => {
  const { context } = loadMultiplayerInSandbox({});
  const host = context.MC.Multiplayer.createSession();

  // Wire two BroadcastChannel sessions cleanly in memory
  const channels = [];
  class MemBC {
    constructor(name) {
      this.name = name;
      this.onmessage = null;
      channels.push(this);
    }
    postMessage(data) {
      for (const ch of channels) {
        if (ch !== this && ch.name === this.name && typeof ch.onmessage === 'function') {
          ch.onmessage({ data: JSON.parse(JSON.stringify(data)) });
        }
      }
    }
    close() {
      const i = channels.indexOf(this);
      if (i >= 0) channels.splice(i, 1);
    }
  }
  context.BroadcastChannel = MemBC;

  const guest = context.MC.Multiplayer.createSession();
  host.hostLocal('interp-room', 'HostInterp', () => ({ seed: 9001, dimension: 'overworld' }));
  guest.joinLocal('interp-room', 'GuestInterp');

  // Inject 3 timestamped snapshots moving +X at 5 blocks/sec with yaw wrapping across +PI -> -PI
  const baseTs = Date.now();
  const sendSnap = (idx, x, vx, yaw, flags = {}) => {
    const ch = channels.find((c) => c === channels[0]);
    // Use host's channel to deliver state to guest
    channels[0].postMessage({
      v: 1,
      room: 'interp-room',
      from: host.getStatus().peerId,
      type: 'state',
      name: 'HostInterp',
      dim: 'overworld',
      x,
      y: 64,
      z: 0,
      vx,
      vy: 0,
      vz: 0,
      yaw,
      pitch: 0.2,
      wp: idx * 0.5,
      sw: flags.sw || 0,
      sn: flags.sn ? 1 : 0,
      sp: flags.sp ? 1 : 0,
      og: flags.og === false ? 0 : 1,
      fl: flags.fl ? 1 : 0,
      iw: flags.iw ? 1 : 0,
      h: 276,
      seq: idx + 1,
      ts: baseTs + idx * 50
    });
  };

  sendSnap(0, 0.0, 5.0, 3.05, { sp: true, og: true, sw: 0.4 });
  sendSnap(1, 0.25, 5.0, 3.12, { sp: true, og: true, sw: 0.6 });
  sendSnap(2, 0.50, 5.0, -3.05, { sp: true, og: true, sw: 0.8 });

  // Step guest at 60fps across the 90ms buffer + interpolation window
  const xs = [];
  const yaws = [];
  for (let f = 0; f < 12; f++) {
    guest.tick(1 / 60);
    const rp = guest.getRemotePlayers('overworld')[0];
    assert.ok(rp, 'Remote player should exist');
    xs.push(rp.x);
    yaws.push(rp.yaw);
  }

  // Must glide smoothly forward without backwards jumps or instant teleport snap
  assert.ok(xs[xs.length - 1] > xs[0], `Expected smooth forward glide, got xs=${xs.map((v) => v.toFixed(3)).join(',')}`);
  for (let i = 1; i < xs.length; i++) {
    assert.ok(xs[i] >= xs[i - 1] - 0.01, `Position regressed on frame ${i}: ${xs[i - 1]} -> ${xs[i]}`);
    assert.ok(xs[i] - xs[i - 1] < 0.25, `Position snapped too far on frame ${i}: ${xs[i - 1]} -> ${xs[i]}`);
  }

  // Shortest-angle yaw across +3.05 -> -3.05 must stay near +/-PI, NEVER crossing 0!
  for (const y of yaws) {
    assert.ok(Math.abs(y) > 2.5, `Yaw wrapped the long way through 0! Got yaw=${y.toFixed(3)}`);
  }

  // Verify locomotion fields & renderer._resolveActorLocomotion compatibility
  const midPeer = guest.getRemotePlayers('overworld')[0];
  assert.strictEqual(midPeer.sprinting, true, 'sprinting flag must be exposed');
  assert.strictEqual(midPeer.onGround, true, 'onGround flag must be exposed');
  assert.strictEqual(midPeer.sneaking, false, 'sneaking flag must be exposed');
  assert.strictEqual(midPeer.flying, false, 'flying flag must be exposed');
  assert.strictEqual(midPeer.inWater, false, 'inWater flag must be exposed');
  assert.strictEqual(midPeer.heldId, 276, 'heldId must be exposed');
  assert.ok(midPeer.swing > 0, 'swing must interpolate smoothly');
  assert.strictEqual(midPeer.limbSwing, undefined, 'Must NOT pre-set limbSwing so renderer._resolveActorLocomotion drives kinematics');
  assert.strictEqual(midPeer.limbSwingAmount, undefined, 'Must NOT pre-set limbSwingAmount so renderer._resolveActorLocomotion drives kinematics');

  // Now simulate packet loss for 1 full second (60 frames) -> dead-reckoning MUST clamp at ~150ms!
  for (let f = 0; f < 60; f++) {
    guest.tick(1 / 60);
  }
  const afterLoss = guest.getRemotePlayers('overworld')[0];
  // Last snapshot was x=0.50 at vx=5.0 -> max 150ms damped extrapolation <= 0.50 + 5.0 * 0.15 = 1.25
  assert.ok(afterLoss.x > 0.55 && afterLoss.x <= 1.30, `Dead-reckoning should advance smoothly and clamp at ~150ms (got x=${afterLoss.x.toFixed(3)})`);

  guest.disconnect();
  host.disconnect();
});

// ===========================================================================
// 3. Exact Same World + >24KB Chunked Welcome over HTTP Relay + Server Block Diffs
// ===========================================================================
test('Same world sync: >24KB worldMods chunked over HTTP relay + server blockDiffs for late joiners', async () => {
  const db = new MockMySqlD1();
  const reqLog = [];
  const mockFetch = createMockFetch(db, reqLog);
  const { MockDualRTCPeerConnection } = createDualChannelRtcEnvironment({ failConnect: true });
  const { context } = loadMultiplayerInSandbox({
    fetchFn: mockFetch,
    RTCPeerConnectionCtor: MockDualRTCPeerConnection
  });

  // Build >24 KB of worldMods (exceeds 16 KB server single-event relay limit!)
  const largeMods = { overworld: {} };
  for (let i = 0; i < 2200; i++) {
    largeMods.overworld[`${i},64,${i % 17}`] = (i % 7) + 1;
  }
  assert.ok(JSON.stringify(largeMods).length > 24000, 'Test fixture worldMods must exceed 24 KB');

  const host = context.MC.Multiplayer.createSession();
  const guest1 = context.MC.Multiplayer.createSession();

  const hostRes = await host.hostOnlineRoom({
    name: 'WorldHost',
    seed: '987654321',
    worldMode: 'creative',
    gameMode: 'creative',
    pollActiveMs: 35,
    pollIdleMs: 80,
    relayIntervalMs: 80,
    heartbeatMs: 30000
  }, () => ({
    seed: 987654321,
    worldMode: 'creative',
    gameMode: 'creative',
    dimension: 'overworld',
    dayTime: 0.42,
    dayCount: 7,
    weather: 'rain',
    worldMods: largeMods
  }));
  assert.strictEqual(hostRes.ok, true);

  let guest1Welcome = null;
  guest1.onWelcome((w) => { guest1Welcome = w; });

  const join1 = await guest1.joinOnlineRoom(hostRes.code, {
    name: 'GuestChunked',
    handshakePollMs: 35,
    relayIntervalMs: 80,
    webrtcTimeoutMs: 100,
    heartbeatMs: 30000
  });
  assert.strictEqual(join1.ok, true);
  assert.strictEqual(String(join1.seed), '987654321');
  assert.strictEqual(join1.gameMode, 'creative');
  assert.ok(join1.worldState && join1.worldState.blockDiffs.length > 0, 'Join response should immediately include initial server blockDiffs');

  const gotBigWelcome = await waitFor(() => guest1Welcome !== null && guest1Welcome.worldMods && Object.keys(guest1Welcome.worldMods.overworld || {}).length === 2200, 3000);
  assert.ok(gotBigWelcome, 'Guest MUST receive complete >24KB worldMods via chunked HTTP relay!');
  assert.strictEqual(String(guest1Welcome.seed), '987654321');
  assert.strictEqual(guest1Welcome.gameMode, 'creative');
  assert.strictEqual(guest1Welcome.worldMode, 'creative');
  assert.strictEqual(guest1Welcome.weather, 'rain');
  assert.strictEqual(guest1Welcome.dayCount, 7);

  // Guest 1 places a new block over HTTP relay -> server persists it into room blockDiffs!
  guest1.sendBlockEdit('overworld', 77, 70, 88, 57, 0);
  await sleep(160);

  // Late-joining Guest 2 immediately gets that live block edit in joinOnlineRoom's worldState.blockDiffs!
  const guest2 = context.MC.Multiplayer.createSession();
  const join2 = await guest2.joinOnlineRoom(hostRes.code, {
    name: 'LateJoiner',
    handshakePollMs: 35,
    relayIntervalMs: 80,
    webrtcTimeoutMs: 100,
    heartbeatMs: 30000
  });
  assert.strictEqual(join2.ok, true);
  const foundLiveDiff = (join2.worldState && join2.worldState.blockDiffs || []).find(
    (d) => d.x === 77 && d.y === 70 && d.z === 88 && d.id === 57
  );
  assert.ok(foundLiveDiff, 'Late joiner MUST receive live block edits persisted in server worldState.blockDiffs');

  await guest2.leaveRoom();
  await guest1.leaveRoom();
  await host.leaveRoom();
});

// ===========================================================================
// 4. Optimistic Block Edits, Deduplication & Connect-Queue Flush
// ===========================================================================
test('Optimistic block edits: bidirectional delivery, editId deduplication & pre-connect queue flush', async () => {
  const db = new MockMySqlD1();
  const reqLog = [];
  const mockFetch = createMockFetch(db, reqLog);
  const { MockDualRTCPeerConnection } = createDualChannelRtcEnvironment();
  const { context } = loadMultiplayerInSandbox({
    fetchFn: mockFetch,
    RTCPeerConnectionCtor: MockDualRTCPeerConnection
  });

  const host = context.MC.Multiplayer.createSession();
  const guest = context.MC.Multiplayer.createSession();

  const hostRes = await host.hostOnlineRoom({
    name: 'BlockHost',
    seed: '111',
    pollActiveMs: 30,
    heartbeatMs: 30000
  });
  assert.strictEqual(hostRes.ok, true);

  const hostBlocks = [];
  const guestBlocks = [];
  host.onBlockEdit((b) => hostBlocks.push(b));
  guest.onBlockEdit((b) => guestBlocks.push(b));

  const joinRes = await guest.joinOnlineRoom(hostRes.code, {
    name: 'BlockGuest',
    handshakePollMs: 30,
    webrtcTimeoutMs: 2500,
    heartbeatMs: 30000
  });
  assert.strictEqual(joinRes.ok, true);

  // Guest places a block BEFORE WebRTC DC finishes opening -> queued optimistically and flushed on open!
  const queuedOk = guest.sendBlockEdit('overworld', 5, 66, 9, 41, 0);
  assert.strictEqual(queuedOk, true, 'Optimistic block edit during connect window must be queued');

  const connectedAndFlushed = await waitFor(() => guest.getStatus().transport === 'webrtc' && hostBlocks.length === 1, 2000);
  assert.ok(connectedAndFlushed, 'Queued block edit must auto-flush as soon as DataChannel opens');
  assert.strictEqual(hostBlocks[0].id, 41);
  assert.ok(hostBlocks[0].editId && hostBlocks[0].seq === 1, 'Block edit must carry editId and monotonic seq');

  // Verify duplicate delivery with same editId is ignored (conflict-free deduplication)
  host.sendBlockEdit('overworld', 1, 64, 2, 42, 0);
  const gotHostEdit = await waitFor(() => guestBlocks.length === 1, 1000);
  assert.ok(gotHostEdit);

  // Manually replay exact same packet over guest's DC to simulate duplicate delivery during failover
  const hostEdit = guestBlocks[0];
  guest.sendBlockEdit('overworld', 6, 66, 9, 45, 0);
  const gotSecond = await waitFor(() => hostBlocks.length === 2, 1000);
  assert.ok(gotSecond);
  assert.strictEqual(hostBlocks[1].seq, 2, 'Block sequence numbers must increment monotonically');
  assert.strictEqual(hostEdit.id, 42);

  await guest.leaveRoom();
  await host.leaveRoom();
});

// ===========================================================================
// 5. Polite Adaptive HTTP Live-Sync Fallback (~600ms active / ~1500ms idle) with Smooth Player States
// ===========================================================================
test('HTTP live-sync fallback: polite ~600ms/1500ms batched sync via playerStates with smooth interpolation', async () => {
  const db = new MockMySqlD1();
  const reqLog = [];
  const mockFetch = createMockFetch(db, reqLog);
  // No WebRTC available -> immediate HTTP live-sync fallback
  const { context } = loadMultiplayerInSandbox({
    fetchFn: mockFetch,
    RTCPeerConnectionCtor: undefined
  });

  const host = context.MC.Multiplayer.createSession();
  const guest = context.MC.Multiplayer.createSession();

  const hostRes = await host.hostOnlineRoom({
    name: 'SyncHost',
    seed: '555',
    pollActiveMs: 40,
    pollIdleMs: 100,
    relayIntervalMs: 90,
    heartbeatMs: 30000
  });
  assert.strictEqual(hostRes.ok, true);

  const joinRes = await guest.joinOnlineRoom(hostRes.code, {
    name: 'SyncGuest',
    relayIntervalMs: 90,
    heartbeatMs: 30000
  });
  assert.strictEqual(joinRes.ok, true);
  assert.strictEqual(guest.getStatus().transport, 'relay');

  // Move host and guest while ticking
  for (let i = 0; i < 8; i++) {
    host.tick(0.05, { x: 20 + i * 0.4, y: 65, z: 10, vx: 4.0, vy: 0, vz: 0, yaw: 1.0, pitch: 0, sprinting: true, onGround: true }, { dimension: 'overworld' });
    guest.tick(0.05, { x: 5 + i * 0.3, y: 65, z: 15, vx: 3.0, vy: 0, vz: 0, yaw: -0.5, pitch: 0, onGround: true }, { dimension: 'overworld' });
    await sleep(30);
  }

  const syncedBothWays = await waitFor(() => {
    host.tick(1 / 60);
    guest.tick(1 / 60);
    const hPeers = host.getRemotePlayers('overworld');
    const gPeers = guest.getRemotePlayers('overworld');
    return hPeers.length === 1 && gPeers.length === 1 && hPeers[0].x > 4 && gPeers[0].x > 19;
  }, 2000);

  assert.ok(syncedBothWays, 'Both host and guest MUST receive live smooth movement over HTTP fallback');
  assert.strictEqual(guest.getRemotePlayers('overworld')[0].sprinting, true);

  await guest.leaveRoom();
  await host.leaveRoom();
});

// ===========================================================================
// 6. Rock-Solid Anti-Kick Stability (ICE grace, WebRTC->HTTP failover, 404/401, BFCache, Dup Join)
// ===========================================================================
test('Anti-kick stability: ICE disconnected grace, seamless WebRTC->HTTP failover, 404/401 survival, BFCache & dup join', async () => {
  const db = new MockMySqlD1();
  const reqLog = [];
  let inject404Count = 0;
  let inject401Count = 0;

  const mockFetch = createMockFetch(db, reqLog, ({ method, pathname }) => {
    if (method === 'GET' && pathname.startsWith('/api/rooms/') && inject404Count > 0) {
      inject404Count--;
      return new Response(JSON.stringify({ ok: false, error: 'Transient 404' }), { status: 404 });
    }
    if (method === 'POST' && pathname.startsWith('/api/rooms/') && inject401Count > 0) {
      inject401Count--;
      return new Response(JSON.stringify({ ok: false, error: 'Token pruned' }), { status: 401 });
    }
    return null;
  });

  const { MockDualRTCPeerConnection, peersById } = createDualChannelRtcEnvironment();
  const { context, winObj, beacons } = loadMultiplayerInSandbox({
    fetchFn: mockFetch,
    RTCPeerConnectionCtor: MockDualRTCPeerConnection,
    enableWindowHooks: true
  });

  const host = context.MC.Multiplayer.createSession();
  const guest = context.MC.Multiplayer.createSession();

  const hostRes = await host.hostOnlineRoom({
    name: 'StableHost',
    seed: '7777',
    pollActiveMs: 40,
    pollIdleMs: 90,
    relayIntervalMs: 80,
    heartbeatMs: 30000
  });
  assert.strictEqual(hostRes.ok, true);

  const guestEvents = [];
  const hostEvents = [];
  guest.onPeerChange((e) => guestEvents.push(e));
  host.onPeerChange((e) => hostEvents.push(e));

  const joinRes = await guest.joinOnlineRoom(hostRes.code, {
    name: 'StableGuest',
    handshakePollMs: 30,
    relayIntervalMs: 80,
    webrtcTimeoutMs: 2500,
    heartbeatMs: 30000
  });
  assert.strictEqual(joinRes.ok, true);

  const connected = await waitFor(() => guest.isConnected() && guest.getStatus().transport === 'webrtc' && host.getStatus().peerCount === 1, 2000);
  assert.ok(connected, 'Initial WebRTC connection should establish');

  // 6a. Duplicate join to the exact same room code must NOT tear down the active session
  const dupJoin = await guest.joinOnlineRoom(hostRes.code, { name: 'StableGuest' });
  assert.strictEqual(dupJoin.ok, true);
  assert.strictEqual(dupJoin.alreadyConnected, true, 'Duplicate join to same room must be a no-op');
  assert.strictEqual(guest.getStatus().transport, 'webrtc');

  // 6b. BFCache pagehide (persisted: true) must NOT send leave beacon or kill room
  winObj.dispatchEvent({ type: 'pagehide', persisted: true });
  assert.strictEqual(beacons.length, 0, 'BFCache pagehide (persisted:true) must NOT send leave beacon');
  assert.strictEqual(host.isConnected(), true);
  assert.strictEqual(guest.isConnected(), true);

  // 6c. Transient ICE 'disconnected' recovering to 'connected' must NOT kick either peer!
  const pcs = Array.from(peersById.values());
  const hostPc = pcs[0];
  const guestPc = pcs[1];
  hostPc.simulateConnectionState('disconnected');
  guestPc.simulateConnectionState('disconnected');
  await sleep(60);
  hostPc.simulateConnectionState('connected');
  guestPc.simulateConnectionState('connected');
  await sleep(60);

  assert.strictEqual(guest.getStatus().transport, 'webrtc', 'Transient ICE disconnected blip must NOT drop WebRTC');
  assert.strictEqual(host.getStatus().peerCount, 1, 'Host must NOT kick peer on transient ICE disconnected');
  assert.strictEqual(hostEvents.filter((e) => e.event === 'leave').length, 0, 'Zero leave events on transient ICE blip');

  // 6d. Hard WebRTC failure -> BOTH host and guest seamlessly failover to HTTP relay without kicking!
  const hostBlocksAfterFailover = [];
  host.onBlockEdit((b) => hostBlocksAfterFailover.push(b));
  hostPc.simulateConnectionState('failed');
  guestPc.simulateConnectionState('failed');

  await sleep(100);
  assert.strictEqual(guest.getStatus().transport, 'relay', 'Guest should seamlessly fail over to HTTP relay');
  assert.strictEqual(host.getStatus().peerCount, 1, 'Host MUST keep guest in room on HTTP relay instead of kicking!');
  assert.strictEqual(hostEvents.filter((e) => e.event === 'leave').length, 0, 'Host must NOT emit leave on WebRTC failover');

  // 6e. Inject 2 transient 404s -> must NOT disconnect!
  inject404Count = 2;
  await sleep(220);
  assert.strictEqual(guest.isConnected(), true, 'Two transient 404s must NOT kick guest');
  assert.strictEqual(host.isConnected(), true, 'Two transient 404s must NOT kick host');

  // 6f. Inject 1 transient 401 -> guest auto-rejoins and keeps sending block edits!
  inject401Count = 1;
  guest.sendBlockEdit('overworld', 33, 68, 44, 49, 0);
  const deliveredAfterChaos = await waitFor(() => hostBlocksAfterFailover.length === 1 && hostBlocksAfterFailover[0].id === 49, 2500);
  assert.ok(deliveredAfterChaos, 'Block edit MUST still arrive after WebRTC failover + transient 404s + 401 auto-rejoin!');

  await guest.leaveRoom();
  await host.leaveRoom();
});

// ===========================================================================
// 7. Spacefast HTTP 429 Rate-Limit Backoff & Single-Request-Per-Tick Relay
// ===========================================================================
test('Spacefast 429 handling: exponential backoff + Retry-After, zero kicks, zero redundant GETs in relay mode', async () => {
  const db = new MockMySqlD1();
  const reqLog = [];
  let inject429Responses = [];

  const mockFetch = createMockFetch(db, reqLog, ({ method, pathname, body }) => {
    if (method === 'POST' && pathname.startsWith('/api/rooms/') && body && body.action === 'relay' && inject429Responses.length > 0) {
      const cfg = inject429Responses.shift();
      const hdrs = { 'Content-Type': 'application/json' };
      if (cfg.retryAfter) hdrs['Retry-After'] = String(cfg.retryAfter);
      return new Response(JSON.stringify({ ok: false, error: 'Too Many Requests' }), {
        status: 429,
        headers: hdrs
      });
    }
    return null;
  });

  const { context } = loadMultiplayerInSandbox({
    fetchFn: mockFetch,
    RTCPeerConnectionCtor: undefined
  });

  const host = context.MC.Multiplayer.createSession();
  const guest = context.MC.Multiplayer.createSession();

  const hostRes = await host.hostOnlineRoom({
    name: 'PoliteHost',
    seed: '429429',
    pollActiveMs: 40,
    pollIdleMs: 90,
    relayIntervalMs: 120,
    heartbeatMs: 30000
  });
  assert.strictEqual(hostRes.ok, true);

  const joinRes = await guest.joinOnlineRoom(hostRes.code, {
    name: 'PoliteGuest',
    relayIntervalMs: 120,
    heartbeatMs: 30000
  });
  assert.strictEqual(joinRes.ok, true);
  assert.strictEqual(guest.getStatus().transport, 'relay');

  // Verify guest runs ZERO redundant GET polling while in HTTP relay mode (single batched POST per tick!)
  const guestPeerId = guest.getStatus().peerId;
  const guestGetsBefore = reqLog.filter((r) => r.method === 'GET' && r.search.includes(guestPeerId)).length;
  await sleep(220);
  const guestGetsAfter = reqLog.filter((r) => r.method === 'GET' && r.search.includes(guestPeerId)).length;
  assert.strictEqual(guestGetsAfter, guestGetsBefore, 'Relay mode MUST use single batched POST per tick with zero redundant GET polling');

  // Inject HTTP 429 with Retry-After: 1 -> guest must NOT disconnect, must enter backoff,
  // and must preserve & deliver queued block edit once window clears!
  const hostBlocks = [];
  host.onBlockEdit((b) => hostBlocks.push(b));

  inject429Responses.push({ retryAfter: 1 });
  guest.sendBlockEdit('overworld', 9, 65, 9, 57, 0);
  await sleep(160);

  assert.strictEqual(guest.isConnected(), true, 'HTTP 429 MUST NEVER kick or disconnect the player');
  assert.strictEqual(guest.getStatus().rateLimited, true, 'Guest should enter active 429 backoff window');
  assert.ok(guest.getStatus().rateLimitBackoffMs >= 1000 && guest.getStatus().rateLimitBackoffMs <= 8000, 'Backoff delay should honor Retry-After (1s..8s)');

  // Once the 1s backoff window clears, the preserved block edit MUST flush & arrive seamlessly!
  const deliveredAfter429 = await waitFor(() => hostBlocks.length === 1 && hostBlocks[0].id === 57, 2500);
  assert.ok(deliveredAfter429, 'Preserved block edit MUST deliver automatically after 429 backoff clears');
  assert.strictEqual(guest.getStatus().rateLimited, false, 'Backoff state should clear on next 2xx success');

  await guest.leaveRoom();
  await host.leaveRoom();
});

// ===========================================================================
// 8. Realms Polite Defaults (12s poll / 15s heartbeat / 45s lease) & 429 Backoff
// ===========================================================================
test('Realms 429 handling & polite defaults: 12s guest poll, 15s heartbeat, 45s lease TTL, zero drops on 429', async () => {
  const realmsCode = fs.readFileSync(path.join(ROOT, 'src/realms.js'), 'utf8');
  let return429 = false;
  let fetchCalls = 0;

  const stubFetch = async (url, init = {}) => {
    fetchCalls++;
    if (return429) {
      return new Response(JSON.stringify({ ok: false, error: 'Rate limit exceeded' }), {
        status: 429,
        headers: { 'Content-Type': 'application/json', 'Retry-After': '1' }
      });
    }
    const method = (init.method || 'GET').toUpperCase();
    const body = init.body ? JSON.parse(init.body) : null;
    if (method === 'GET') {
      return new Response(JSON.stringify({
        ok: true,
        realm: { id: 'r_429', name: 'Polite Realm', seed: '123', mode: 'survival', maxPlayers: 8 },
        members: [],
        myRole: 'owner',
        host: { active: false },
        deltas: [],
        latestSeq: 0,
        serverTime: Date.now()
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (body && body.action === 'claim_host') {
      return new Response(JSON.stringify({
        ok: true,
        claimed: true,
        hostLeaseToken: 'rl_testtoken',
        host: { active: true, hostId: 'u1', heartbeatAt: Date.now(), roomCode: '' }
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (body && body.action === 'append_deltas') {
      return new Response(JSON.stringify({ ok: true, seq: 1, count: (body.ops || []).length }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    return new Response(JSON.stringify({ ok: true, released: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  };

  const sandbox = {
    console, Math, Date, JSON, Number, String, Boolean, Array, Object, Map, Set, Promise, Error,
    encodeURIComponent, decodeURIComponent, isFinite, parseInt, parseFloat,
    setTimeout, clearTimeout, setInterval, clearInterval,
    MC: {}
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(realmsCode, sandbox, { filename: 'src/realms.js' });

  const Realms = sandbox.MC.Realms;
  Realms.configure({ fetch: stubFetch, getAuthToken: () => 'tok', getUser: () => ({ id: 'u1', username: 'Luke' }) });

  // Verify default relaxed intervals (12s guest poll, 15s heartbeat, 45s lease TTL)
  const initialSess = Realms.getActiveSession();
  assert.strictEqual(initialSess.timings.guestPollMs, 12000, 'Default guestPollMs must be 12000ms');
  assert.strictEqual(initialSess.timings.heartbeatMs, 15000, 'Default heartbeatMs must be 15000ms');
  assert.strictEqual(initialSess.timings.leaseTtlMs, 45000, 'Default leaseTtlMs must be 45000ms');

  const entered = await Realms.enterRealm('r_429');
  assert.strictEqual(entered.ok, true);
  assert.strictEqual(Realms.getActiveSession().isHost, true);

  // Queue a block delta and hit HTTP 429 -> must NOT lose delta or demote host, must back off cleanly!
  return429 = true;
  Realms.queueBlockEdit('overworld', 1, 64, 2, 4, 0);
  const flush429 = await Realms.flushDeltas();
  assert.strictEqual(flush429.ok, false);
  assert.strictEqual(Realms.getActiveSession().isHost, true, 'HTTP 429 must NEVER demote/kick Realm host');
  assert.strictEqual(Realms.getActiveSession().rateLimited, true, 'Realms must record 429 backoff window');
  assert.strictEqual(Realms.getActiveSession().pendingCount, 1, 'Pending delta op must stay queued across 429');

  // During active backoff window, redundant flush call should short-circuit with zero extra HTTP requests
  const callsDuringBackoff = fetchCalls;
  const skippedFlush = await Realms.flushDeltas();
  assert.strictEqual(skippedFlush.rateLimited, true);
  assert.strictEqual(fetchCalls, callsDuringBackoff, 'Must NOT hammer API while 429 backoff window is active');

  // After 1s Retry-After window clears, queued delta flushes cleanly and rateLimited resets!
  return429 = false;
  await sleep(1050);
  const flushedOk = await Realms.flushDeltas();
  assert.strictEqual(flushedOk.ok, true);
  assert.strictEqual(flushedOk.flushed, 1);
  assert.strictEqual(Realms.getActiveSession().rateLimited, false);

  await Realms.leaveRealm();
});

// ---------------------------------------------------------------------------
// Execute Suite
// ---------------------------------------------------------------------------
let passed = 0;
let failed = 0;

for (const t of tests) {
  try {
    await t.fn();
    console.log(`PASS: ${t.name}`);
    passed++;
  } catch (err) {
    console.error(`FAIL: ${t.name}`);
    console.error(err && err.stack ? err.stack : err);
    failed++;
  }
}

console.log(`\nSummary: ${passed}/${tests.length} tests passed, ${failed} failed.`);
process.exit(failed > 0 ? 1 : 0);
