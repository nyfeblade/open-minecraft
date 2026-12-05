#!/usr/bin/env node
/**
 * OpenVoxel Hybrid WebRTC UDP Fast-Path Test Suite (`src/mp_webrtc_fastpath.js`)
 *
 * Covers:
 *   1. Module loading, exports, default STUN config & build.mjs static safety checks
 *   2. Deterministic polite-peer mesh handshake & 3-peer full mesh
 *   3. Simultaneous SDP glare resolution (impolite ignores, polite rolls back & answers)
 *   4. Early ICE candidate buffering + 60ms ICE batching + end-of-candidates flush + chunk cap
 *   5. Unreliable `ov-fast` 25Hz transform throttling, out-of-order `seq` dropping, `mob_snap` & backpressure
 *   6. Reliable `ov-rel` block/chat/combat/co-op delivery & 512-entry ring-buffer `eid` deduplication
 *   7. Adaptive HTTP interval transitions (solo 2000ms -> negotiating 180ms -> P2P steady 2500ms -> durable flush 750ms -> fallback 200ms)
 *   8. Transient disconnect grace (<4s recovery) vs sustained disconnect/failure 3x backoff retry -> HTTP fallback
 *   9. Peer leave cleanup, host-migration mesh continuity, `destroy()` idempotency & missing-WebRTC fallback
 *  10. `ping`/`pong` EWMA RTT telemetry & `onStatsChange` transitions
 *  11. Real Chromium headless `RTCPeerConnection` loopback test (two real browser instances exchanging `ov-fast` + `ov-rel` + `ping`/`pong`)
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import http from 'node:http';
import vm from 'node:vm';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const MODULE_PATH = path.join(ROOT, 'src', 'mp_webrtc_fastpath.js');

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

function loadFastPathClass() {
  const code = fs.readFileSync(MODULE_PATH, 'utf8');
  const sandbox = {
    console,
    Math,
    Date,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    Promise,
    JSON,
    RegExp,
    Error,
    TypeError,
    Uint8Array,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    window: null,
    globalThis: null
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.MC = {};
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: 'src/mp_webrtc_fastpath.js' });
  return { sandbox, MPWebRTCFastPath: sandbox.MC.MPWebRTCFastPath, code };
}

// ===========================================================================
// Deterministic Virtual Clock & Timer Harness
// ===========================================================================
function createVirtualClock(startMs = 10000) {
  let now = startMs;
  let nextId = 1;
  const timers = new Map();

  function schedule(fn, delayMs, repeat) {
    const id = nextId++;
    const d = Math.max(0, Number(delayMs) || 0);
    timers.set(id, { id, fn, at: now + d, interval: repeat ? Math.max(1, d) : 0 });
    return id;
  }

  function clear(id) {
    timers.delete(id);
  }

  async function flushMicrotasks(rounds = 8) {
    for (let i = 0; i < rounds; i++) {
      await Promise.resolve();
    }
  }

  async function advance(ms) {
    const target = now + ms;
    while (true) {
      let next = null;
      for (const t of timers.values()) {
        if (t.at <= target && (!next || t.at < next.at || (t.at === next.at && t.id < next.id))) {
          next = t;
        }
      }
      if (!next) break;
      now = next.at;
      if (next.interval > 0) {
        next.at = now + next.interval;
      } else {
        timers.delete(next.id);
      }
      next.fn();
      await flushMicrotasks();
    }
    now = target;
    await flushMicrotasks();
  }

  return {
    now: () => now,
    setNow: (v) => { now = v; },
    setTimeout: (fn, ms) => schedule(fn, ms, false),
    clearTimeout: (id) => clear(id),
    setInterval: (fn, ms) => schedule(fn, ms, true),
    clearInterval: (id) => clear(id),
    advance,
    flushMicrotasks,
    activeTimerCount: () => timers.size
  };
}

// ===========================================================================
// Realistic Mock RTCPeerConnection & RTCDataChannel Harness
// ===========================================================================
function createMockWebRTCNetwork() {
  const allPcs = [];
  let pcSeq = 0;

  class MockDataChannel {
    constructor(label, opts, ownerPc) {
      this.label = label;
      this.ordered = opts && opts.ordered !== undefined ? Boolean(opts.ordered) : true;
      this.maxRetransmits = opts && opts.maxRetransmits !== undefined ? opts.maxRetransmits : null;
      this.readyState = 'connecting';
      this.bufferedAmount = 0;
      this.onopen = null;
      this.onclose = null;
      this.onerror = null;
      this.onmessage = null;
      this._ownerPc = ownerPc;
      this._remote = null;
      this._sentCount = 0;
    }

    _link(other) {
      this._remote = other;
      other._remote = this;
    }

    _open() {
      if (this.readyState === 'open' || this.readyState === 'closed') return;
      this.readyState = 'open';
      if (typeof this.onopen === 'function') this.onopen({ target: this });
    }

    send(data) {
      if (this.readyState !== 'open') {
        throw new Error(`DataChannel ${this.label} not open (${this.readyState})`);
      }
      this._sentCount += 1;
      if (this._remote && this._remote.readyState === 'open' && typeof this._remote.onmessage === 'function') {
        this._remote.onmessage({ data: String(data) });
      }
    }

    close() {
      if (this.readyState === 'closed') return;
      this.readyState = 'closed';
      if (typeof this.onclose === 'function') this.onclose({ target: this });
      if (this._remote && this._remote.readyState !== 'closed') {
        this._remote.readyState = 'closed';
        if (typeof this._remote.onclose === 'function') this._remote.onclose({ target: this._remote });
      }
    }
  }

  class MockRTCPeerConnection {
    constructor(config) {
      this.id = ++pcSeq;
      this.config = config;
      this.signalingState = 'stable';
      this.iceConnectionState = 'new';
      this.connectionState = 'new';
      this.localDescription = null;
      this.remoteDescription = null;
      this.onicecandidate = null;
      this.onnegotiationneeded = null;
      this.ondatachannel = null;
      this.oniceconnectionstatechange = null;
      this.onconnectionstatechange = null;
      this.onsignalingstatechange = null;

      this.channels = new Map();
      this.addedCandidates = [];
      this.rollbackCount = 0;
      this.iceRestartOffers = 0;
      this.closed = false;
      allPcs.push(this);
    }

    createDataChannel(label, opts) {
      const ch = new MockDataChannel(label, opts || {}, this);
      this.channels.set(label, ch);
      return ch;
    }

    async createOffer(opts) {
      if (opts && opts.iceRestart) this.iceRestartOffers += 1;
      const chSpecs = [];
      for (const [label, ch] of this.channels.entries()) {
        chSpecs.push({ label, ordered: ch.ordered, maxRetransmits: ch.maxRetransmits });
      }
      return {
        type: 'offer',
        sdp: JSON.stringify({ pcId: this.id, iceRestart: Boolean(opts && opts.iceRestart), channels: chSpecs })
      };
    }

    async createAnswer() {
      return {
        type: 'answer',
        sdp: JSON.stringify({ pcId: this.id, kind: 'answer' })
      };
    }

    async setLocalDescription(desc) {
      if (desc && desc.type === 'rollback') {
        this.rollbackCount += 1;
        this.localDescription = null;
        this.signalingState = 'stable';
        return;
      }
      this.localDescription = { type: desc.type, sdp: desc.sdp };
      if (desc.type === 'offer') {
        this.signalingState = 'have-local-offer';
      } else if (desc.type === 'answer') {
        this.signalingState = 'stable';
        this._completePairIfReady();
      }
    }

    async setRemoteDescription(desc) {
      this.remoteDescription = { type: desc.type, sdp: desc.sdp };
      if (desc.type === 'offer') {
        this.signalingState = 'have-remote-offer';
      } else if (desc.type === 'answer') {
        this.signalingState = 'stable';
        this._completePairIfReady();
      }
    }

    async addIceCandidate(cand) {
      if (!this.remoteDescription) {
        throw new Error('Cannot addIceCandidate before remoteDescription');
      }
      this.addedCandidates.push(cand);
    }

    _emitIceCandidate(candStr) {
      if (this.closed || typeof this.onicecandidate !== 'function') return;
      if (candStr === null) {
        this.onicecandidate({ candidate: null });
      } else {
        this.onicecandidate({
          candidate: {
            candidate: candStr,
            sdpMid: '0',
            sdpMLineIndex: 0
          }
        });
      }
    }

    _setStates(iceState, connState) {
      if (this.closed) return;
      this.iceConnectionState = iceState;
      this.connectionState = connState || iceState;
      if (typeof this.oniceconnectionstatechange === 'function') this.oniceconnectionstatechange();
      if (typeof this.onconnectionstatechange === 'function') this.onconnectionstatechange();
    }

    _completePairIfReady() {
      if (this.closed || !this.remoteDescription || !this.localDescription) return;
      let remoteMeta = null;
      try { remoteMeta = JSON.parse(this.remoteDescription.sdp); } catch (_) {}
      if (!remoteMeta || !remoteMeta.pcId) return;
      const peerPc = allPcs.find((p) => p.id === remoteMeta.pcId && !p.closed);
      if (!peerPc) return;

      // Connect channels created by whichever side sent the offer
      const offerer = this.localDescription.type === 'offer' ? this : peerPc;
      const answerer = offerer === this ? peerPc : this;

      for (const [label, offerCh] of offerer.channels.entries()) {
        let answerCh = answerer.channels.get(label);
        if (!answerCh || answerCh.readyState === 'closed') {
          answerCh = new MockDataChannel(label, {
            ordered: offerCh.ordered,
            maxRetransmits: offerCh.maxRetransmits
          }, answerer);
          answerer.channels.set(label, answerCh);
          if (typeof answerer.ondatachannel === 'function') {
            answerer.ondatachannel({ channel: answerCh });
          }
        }
        offerCh._link(answerCh);
        offerCh._open();
        answerCh._open();
      }

      offerer._setStates('connected', 'connected');
      answerer._setStates('connected', 'connected');
    }

    close() {
      if (this.closed) return;
      this.closed = true;
      this.signalingState = 'closed';
      this.iceConnectionState = 'closed';
      this.connectionState = 'closed';
      for (const ch of this.channels.values()) {
        ch.close();
      }
    }
  }

  return {
    MockRTCPeerConnection,
    getAllPcs: () => allPcs
  };
}

// ===========================================================================
// Run Tests
// ===========================================================================
async function run() {
  console.log('\nOpenVoxel Hybrid WebRTC UDP Fast-Path Tests\n');

  const { MPWebRTCFastPath, code } = loadFastPathClass();

  // 1. Static checks & exports
  await test('1. Module exports, default STUN servers & build.mjs safety checks', () => {
    assert.equal(typeof MPWebRTCFastPath, 'function');
    assert.equal(typeof MPWebRTCFastPath.create, 'function');
    assert.equal(typeof MPWebRTCFastPath.makeEventId, 'function');
    assert.equal(typeof MPWebRTCFastPath.createDedupeCache, 'function');
    assert.equal(MPWebRTCFastPath.CHANNEL_FAST, 'ov-fast');
    assert.equal(MPWebRTCFastPath.CHANNEL_RELIABLE, 'ov-rel');

    const stunUrls = MPWebRTCFastPath.DEFAULT_ICE_SERVERS.map((s) => s.urls);
    assert.ok(stunUrls.includes('stun:stun.l.google.com:19302'));
    assert.ok(stunUrls.includes('stun:stun1.l.google.com:19302'));
    assert.ok(stunUrls.includes('stun:stun.cloudflare.com:3478'));

    // Ensure zero forbidden URLs or HTML tags per build.mjs rules
    assert.equal(/https?:\/\//i.test(code), false, 'Must not contain http:// or https:// URLs');
    assert.equal(/<\/script/i.test(code), false, 'Must not contain closing script tag');
    assert.equal(/<link\b/i.test(code), false, 'Must not contain <link tag');
  });

  // 2. Deterministic polite-peer mesh handshake & 3-peer full mesh
  await test('2. Deterministic polite-peer 3-peer mesh handshake & channel config', async () => {
    const clock = createVirtualClock();
    const netMock = createMockWebRTCNetwork();
    const signalQueue = [];

    const peers = {};
    const ids = ['p_alice', 'p_bob', 'p_charlie'];
    for (const id of ids) {
      peers[id] = new MPWebRTCFastPath({
        localPeerId: id,
        RTCPeerConnection: netMock.MockRTCPeerConnection,
        now: clock.now,
        setTimeout: clock.setTimeout,
        clearTimeout: clock.clearTimeout,
        setInterval: clock.setInterval,
        clearInterval: clock.clearInterval,
        onSignal: (sig) => signalQueue.push(sig)
      });
    }

    // Verify deterministic polite-peer rule: String(local) > String(remote)
    assert.equal(peers.p_alice.isPoliteFor('p_bob'), false);
    assert.equal(peers.p_bob.isPoliteFor('p_alice'), true);
    assert.equal(peers.p_charlie.isPoliteFor('p_bob'), true);
    assert.equal(peers.p_bob.isPoliteFor('p_charlie'), false);

    // Sync all 3 peers into full mesh
    for (const id of ids) {
      peers[id].syncPeers(ids);
    }

    // Drain signaling relay (broadcasting every signal to ALL peers to also verify to/from filtering!)
    for (let round = 0; round < 6; round++) {
      await clock.flushMicrotasks();
      const batch = signalQueue.splice(0);
      for (const sig of batch) {
        for (const id of ids) {
          await peers[id].handleSignal(sig);
        }
      }
    }
    await clock.flushMicrotasks();

    // Every peer should have 2/2 connected peers and transport === 'p2p'
    for (const id of ids) {
      const st = peers[id].getStats();
      assert.equal(st.transport, 'p2p', `${id} should be p2p`);
      assert.equal(st.connectedPeers, 2, `${id} should have 2 connected peers`);
      assert.equal(st.totalPeers, 2);
    }

    // Verify exact DataChannel options on impolite-created channels
    const aliceBobPeer = peers.p_alice._peers.get('p_bob');
    assert.equal(aliceBobPeer.fastChannel.label, 'ov-fast');
    assert.equal(aliceBobPeer.fastChannel.ordered, false);
    assert.equal(aliceBobPeer.fastChannel.maxRetransmits, 0);
    assert.equal(aliceBobPeer.relChannel.label, 'ov-rel');
    assert.equal(aliceBobPeer.relChannel.ordered, true);

    for (const id of ids) peers[id].destroy();
    assert.equal(clock.activeTimerCount(), 0, 'All timers must be cleaned up on destroy');
  });

  // 3. Simultaneous SDP glare resolution
  await test('3. Simultaneous SDP glare resolution (impolite ignores, polite rolls back)', async () => {
    const clock = createVirtualClock();
    const netMock = createMockWebRTCNetwork();
    const signalsFromAlpha = [];
    const signalsFromBeta = [];

    // p_alpha < p_beta => alpha is impolite, beta is polite
    const alpha = new MPWebRTCFastPath({
      localPeerId: 'p_alpha',
      RTCPeerConnection: netMock.MockRTCPeerConnection,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      setInterval: clock.setInterval,
      clearInterval: clock.clearInterval,
      onSignal: (s) => signalsFromAlpha.push(s)
    });
    const beta = new MPWebRTCFastPath({
      localPeerId: 'p_beta',
      RTCPeerConnection: netMock.MockRTCPeerConnection,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      setInterval: clock.setInterval,
      clearInterval: clock.clearInterval,
      onSignal: (s) => signalsFromBeta.push(s)
    });

    alpha.syncPeers(['p_beta']);
    beta.syncPeers(['p_alpha']);

    // Force polite peer (beta) to also initiate an offer simultaneously before either offer is delivered!
    await beta.initiateOffer('p_alpha');
    await clock.flushMicrotasks();

    assert.equal(signalsFromAlpha.length, 1, 'Alpha should have emitted an offer');
    assert.equal(signalsFromAlpha[0].type, 'rtc_offer');
    assert.equal(signalsFromBeta.length, 1, 'Beta should also have emitted a colliding offer');
    assert.equal(signalsFromBeta[0].type, 'rtc_offer');

    const alphaOffer = signalsFromAlpha.shift();
    const betaOffer = signalsFromBeta.shift();

    // Deliver colliding offers in parallel!
    await Promise.all([
      alpha.handleSignal(betaOffer),
      beta.handleSignal(alphaOffer)
    ]);
    await clock.flushMicrotasks();

    // Impolite alpha must ignore beta's colliding offer
    assert.equal(alpha.getStats().peerStats.p_beta.glareIgnoredCount, 1);
    // Polite beta must roll back its local offer and emit rtc_answer
    assert.equal(beta.getStats().peerStats.p_alpha.glareRollbackCount, 1);
    assert.equal(signalsFromBeta.length, 1);
    assert.equal(signalsFromBeta[0].type, 'rtc_answer');

    // Deliver beta's answer to alpha
    await alpha.handleSignal(signalsFromBeta.shift());
    await clock.flushMicrotasks();

    assert.equal(alpha.getStats().transport, 'p2p');
    assert.equal(beta.getStats().transport, 'p2p');
    assert.equal(alpha._peers.get('p_beta').pc.signalingState, 'stable');
    assert.equal(beta._peers.get('p_alpha').pc.signalingState, 'stable');
    assert.equal(beta._peers.get('p_alpha').pc.rollbackCount, 1);

    alpha.destroy();
    beta.destroy();
  });

  // 4. ICE candidate batching, chunking & pre-remoteDescription buffering
  await test('4. ICE candidate 60ms batching, end-of-candidates flush & early candidate buffering', async () => {
    const clock = createVirtualClock();
    const netMock = createMockWebRTCNetwork();
    const emittedA = [];
    const emittedB = [];

    const a = new MPWebRTCFastPath({
      localPeerId: 'p_1',
      iceBatchWindowMs: 60,
      maxIcePerBatch: 12,
      RTCPeerConnection: netMock.MockRTCPeerConnection,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      setInterval: clock.setInterval,
      clearInterval: clock.clearInterval,
      onSignal: (s) => emittedA.push(s)
    });
    const b = new MPWebRTCFastPath({
      localPeerId: 'p_2',
      iceBatchWindowMs: 60,
      RTCPeerConnection: netMock.MockRTCPeerConnection,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      setInterval: clock.setInterval,
      clearInterval: clock.clearInterval,
      onSignal: (s) => emittedB.push(s)
    });

    a.syncPeers(['p_2']);
    b.syncPeers(['p_1']);
    await clock.flushMicrotasks();

    const offer = emittedA.shift();
    assert.equal(offer.type, 'rtc_offer');

    // Emit 5 ICE candidates from A within 20ms -> should batch into ONE rtc_ice after 60ms
    const pcA = a._peers.get('p_2').pc;
    for (let i = 0; i < 5; i++) {
      pcA._emitIceCandidate(`candidate:${i} 1 udp 2122260223 192.168.1.${i + 1} 5000${i} typ host`);
    }
    assert.equal(emittedA.length, 0, 'Candidates should be buffered during 60ms window');
    assert.equal(a.hasPendingOutboundSignals(), true);

    await clock.advance(59);
    assert.equal(emittedA.length, 0, 'Still inside 60ms batch window');
    await clock.advance(1);
    assert.equal(emittedA.length, 1, 'Should emit single batched rtc_ice at 60ms');
    assert.equal(emittedA[0].type, 'rtc_ice');
    assert.equal(emittedA[0].candidates.length, 5);

    // Emit 2 more candidates then end-of-candidates (null) -> immediate flush without waiting 60ms
    pcA._emitIceCandidate('candidate:5 1 udp 100 1.2.3.4 50005 typ srflx');
    pcA._emitIceCandidate('candidate:6 1 udp 100 1.2.3.4 50006 typ srflx');
    pcA._emitIceCandidate(null);
    assert.equal(emittedA.length, 2, 'End-of-candidates should flush immediately');
    assert.equal(emittedA[1].candidates.length, 2);

    // Deliver rtc_ice to B BEFORE B receives the offer (tests early-candidate buffering!)
    const ice1 = emittedA.shift();
    const ice2 = emittedA.shift();
    await b.handleSignal(ice1);
    await b.handleSignal(ice2);
    const pcB = b._peers.get('p_1').pc;
    assert.equal(pcB.addedCandidates.length, 0, 'Buffered until remoteDescription is set');

    // Now deliver the offer to B -> buffered ICE candidates must flush automatically!
    await b.handleSignal(offer);
    await clock.flushMicrotasks();
    assert.equal(pcB.addedCandidates.length, 7, 'All 7 buffered candidates should be added after setRemoteDescription');

    // Verify chunk cap (>12 candidates emits immediately when hitting 12)
    for (let i = 0; i < 14; i++) {
      pcA._emitIceCandidate(`candidate:burst_${i} 1 udp 100 10.0.0.1 ${6000 + i} typ host`);
    }
    assert.equal(emittedA.length, 1, 'Hitting maxIcePerBatch=12 flushes first chunk immediately');
    assert.equal(emittedA[0].candidates.length, 12);
    await clock.advance(60);
    assert.equal(emittedA.length, 2);
    assert.equal(emittedA[1].candidates.length, 2);

    a.destroy();
    b.destroy();
  });

  // 5. Unreliable `ov-fast` 25Hz transform delivery + out-of-order `seq` dropping + `mob_snap`
  await test('5. Unreliable ov-fast 25Hz throttling, out-of-order seq drop, mob_snap & backpressure', async () => {
    const clock = createVirtualClock();
    const netMock = createMockWebRTCNetwork();
    const receivedTransforms = [];
    const receivedMobs = [];
    const sigs = [];

    const host = new MPWebRTCFastPath({
      localPeerId: 'p_a',
      RTCPeerConnection: netMock.MockRTCPeerConnection,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      setInterval: clock.setInterval,
      clearInterval: clock.clearInterval,
      onSignal: (s) => sigs.push(s)
    });
    const guest = new MPWebRTCFastPath({
      localPeerId: 'p_b',
      RTCPeerConnection: netMock.MockRTCPeerConnection,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      setInterval: clock.setInterval,
      clearInterval: clock.clearInterval,
      onSignal: (s) => sigs.push(s),
      onTransform: (pid, tx) => receivedTransforms.push({ pid, tx }),
      onMobSnapshot: (pid, snap) => receivedMobs.push({ pid, snap })
    });

    host.syncPeers(['p_b']);
    guest.syncPeers(['p_a']);
    for (let r = 0; r < 4; r++) {
      await clock.flushMicrotasks();
      for (const s of sigs.splice(0)) {
        await host.handleSignal(s);
        await guest.handleSignal(s);
      }
    }
    assert.equal(host.getStats().transport, 'p2p');

    // First send goes through
    const r1 = host.sendTransform({
      pos: [10.5, 65, -4.2],
      yaw: 1.25,
      pitch: -0.3,
      crouch: true,
      swing: 0.75,
      held: 'diamond_sword',
      offhand: 'shield',
      hp: 18,
      hurt: 2,
      burning: true,
      gamemode: 'survival'
    });
    assert.equal(r1.sent, 1);
    assert.equal(r1.throttled, false);
    assert.equal(r1.seq, 1);
    assert.equal(receivedTransforms.length, 1);
    assert.deepEqual(receivedTransforms[0].tx.pos, [10.5, 65, -4.2]);
    assert.equal(receivedTransforms[0].tx.held, 'diamond_sword');
    assert.equal(receivedTransforms[0].tx.offhand, 'shield');
    assert.equal(receivedTransforms[0].tx.hp, 18);
    assert.equal(receivedTransforms[0].tx.hurt, 2);
    assert.equal(receivedTransforms[0].tx.burning, true);
    assert.equal(receivedTransforms[0].tx.crouch, true);
    assert.equal(receivedTransforms[0].tx.gamemode, 'survival');

    // Second send 20ms later is throttled (25Hz = 40ms)
    await clock.advance(20);
    const r2 = host.sendTransform({ pos: [11, 65, -4] });
    assert.equal(r2.throttled, true);
    assert.equal(r2.sent, 0);
    assert.equal(receivedTransforms.length, 1);

    // After another 20ms (total 40ms), send succeeds with seq=2
    await clock.advance(20);
    const r3 = host.sendTransform({ pos: [12, 65, -4] });
    assert.equal(r3.throttled, false);
    assert.equal(r3.sent, 1);
    assert.equal(r3.seq, 2);
    assert.equal(receivedTransforms.length, 2);

    // Inject out-of-order stale transform packets (seq=5, then stale seq=3, stale seq=5, fresh seq=6)
    const guestFastCh = guest._peers.get('p_a').fastChannel;
    guestFastCh.onmessage({ data: JSON.stringify({ t: 'tx', seq: 5, pos: [15, 65, 0], ts: clock.now() }) });
    guestFastCh.onmessage({ data: JSON.stringify({ t: 'tx', seq: 3, pos: [13, 65, 0], ts: clock.now() }) });
    guestFastCh.onmessage({ data: JSON.stringify({ t: 'tx', seq: 5, pos: [15, 65, 0], ts: clock.now() }) });
    guestFastCh.onmessage({ data: JSON.stringify({ t: 'tx', seq: 6, pos: [16, 65, 0], ts: clock.now() }) });

    assert.equal(receivedTransforms.length, 4, 'Stale seq=3 and dup seq=5 must be dropped');
    assert.equal(receivedTransforms[2].tx.seq, 5);
    assert.equal(receivedTransforms[3].tx.seq, 6);
    assert.equal(guest.getStats().peerStats.p_a.droppedStaleTransforms, 2);

    // Mob snapshot delivery + out-of-order mob_snap drop
    const ms1 = host.sendMobSnapshot({ mobs: [{ id: 'm1', type: 'zombie', x: 3, y: 64, z: 5 }] });
    assert.equal(ms1.sent, 1);
    assert.equal(receivedMobs.length, 1);
    assert.equal(receivedMobs[0].snap.snap.mobs[0].type, 'zombie');
    guestFastCh.onmessage({ data: JSON.stringify({ t: 'mob_snap', seq: 1, snap: { mobs: [] } }) });
    assert.equal(receivedMobs.length, 1, 'Stale mob_snap seq must be dropped');

    // Backpressure guard skips UDP send if bufferedAmount exceeds limit
    host._peers.get('p_b').fastChannel.bufferedAmount = 100000;
    await clock.advance(40);
    const rBP = host.sendTransform({ pos: [20, 65, 0] });
    assert.equal(rBP.sent, 0, 'Must skip ov-fast send when channel is backpressured');

    host.destroy();
    guest.destroy();
  });

  // 6. Reliable `ov-rel` delivery + `eid` deduplication against HTTP echo + 512 ring buffer
  await test('6. Reliable ov-rel events & 512-entry ring-buffer eid deduplication across P2P/HTTP', async () => {
    const clock = createVirtualClock();
    const netMock = createMockWebRTCNetwork();
    const sigs = [];
    const receivedRel = [];

    const host = new MPWebRTCFastPath({
      localPeerId: 'p_host',
      dedupeCapacity: 512,
      RTCPeerConnection: netMock.MockRTCPeerConnection,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      setInterval: clock.setInterval,
      clearInterval: clock.clearInterval,
      onSignal: (s) => sigs.push(s)
    });
    const guest = new MPWebRTCFastPath({
      localPeerId: 'p_guest',
      dedupeCapacity: 512,
      RTCPeerConnection: netMock.MockRTCPeerConnection,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      setInterval: clock.setInterval,
      clearInterval: clock.clearInterval,
      onSignal: (s) => sigs.push(s),
      onReliableEvent: (pid, ev) => receivedRel.push({ pid, ev })
    });

    host.syncPeers(['p_guest']);
    guest.syncPeers(['p_host']);
    for (let r = 0; r < 4; r++) {
      await clock.flushMicrotasks();
      for (const s of sigs.splice(0)) {
        await host.handleSignal(s);
        await guest.handleSignal(s);
      }
    }

    // Send block edit, chat, combat, be_sync, drop_spawn, pvp_toggle over ov-rel
    const blk = host.sendReliable('block', { dim: 'overworld', x: 5, y: 64, z: -2, id: 41, meta: 0 });
    assert.equal(blk.allDelivered, true);
    assert.deepEqual(Array.from(blk.sentPeers), ['p_guest']);
    assert.deepEqual(Array.from(blk.pendingPeers), []);
    assert.ok(blk.eid && blk.eid.includes('block'));

    const chat = host.sendReliable('chat', { name: 'Host', text: 'hello p2p!' });
    const combat = host.sendReliable('combat', { targetId: 'p_guest', damage: 4 });
    const be = host.sendReliable('be_sync', { key: 'overworld:1:64:1', type: 'chest', rev: 2 });

    assert.equal(receivedRel.length, 4);
    assert.equal(receivedRel[0].ev.kind, 'block');
    assert.equal(receivedRel[0].ev.data.id, 41);
    assert.equal(receivedRel[0].ev.transport, 'p2p');
    assert.equal(receivedRel[1].ev.kind, 'chat');
    assert.equal(receivedRel[2].ev.kind, 'combat');
    assert.equal(receivedRel[3].ev.kind, 'be_sync');

    // Simulate HTTP sync later echoing the exact same block & chat events: guest must dedupe!
    assert.equal(guest.isDuplicate(blk.eid), true);
    assert.equal(guest.isDuplicate(chat.eid), true);
    assert.equal(guest.isDuplicate(combat.eid), true);
    assert.equal(guest.isDuplicate(be.eid), true);

    // Reverse order: event arrives via HTTP FIRST (markSeen), then arrives late over P2P ov-rel -> ignored!
    const httpFirstEid = host.makeEventId('p_host', 'drop_claim');
    assert.equal(guest.isDuplicate(httpFirstEid), false);
    assert.equal(guest.markSeen(httpFirstEid), true);
    assert.equal(guest.isDuplicate(httpFirstEid), true);
    host.sendReliable('drop_claim', { dropId: 'd_99' }, { eid: httpFirstEid });
    assert.equal(receivedRel.length, 4, 'Late P2P copy of HTTP-already-seen eid must be ignored');

    // Ring-buffer bounded capacity test (512 entries)
    const cache = MPWebRTCFastPath.createDedupeCache(512);
    const ids = [];
    for (let i = 0; i < 600; i++) {
      const eid = MPWebRTCFastPath.makeEventId('p_x', 'block');
      ids.push(eid);
      assert.equal(cache.add(eid), true);
    }
    assert.equal(cache.size(), 512, 'Ring buffer must stay bounded at 512');
    assert.equal(cache.has(ids[0]), false, 'Oldest entries must be evicted');
    assert.equal(cache.has(ids[87]), false, 'Entry #87 (600-512-1) must be evicted');
    assert.equal(cache.has(ids[88]), true, 'Entry #88 must still be retained');
    assert.equal(cache.has(ids[599]), true, 'Newest entry must be retained');

    host.destroy();
    guest.destroy();
  });

  // 7. Adaptive HTTP interval transitions
  await test('7. Adaptive HTTP interval: solo(2000) -> negotiating(180) -> steady(2500) -> durable(750) -> fallback(200)', async () => {
    const clock = createVirtualClock();
    const netMock = createMockWebRTCNetwork();
    const sigs = [];

    const host = new MPWebRTCFastPath({
      localPeerId: 'p_a',
      RTCPeerConnection: netMock.MockRTCPeerConnection,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      setInterval: clock.setInterval,
      clearInterval: clock.clearInterval,
      onSignal: (s) => sigs.push(s)
    });
    const guest = new MPWebRTCFastPath({
      localPeerId: 'p_b',
      RTCPeerConnection: netMock.MockRTCPeerConnection,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      setInterval: clock.setInterval,
      clearInterval: clock.clearInterval,
      onSignal: (s) => sigs.push(s)
    });

    // Stage 1: Solo room (0 remote peers) -> 2000ms
    assert.equal(host.getRecommendedHttpIntervalMs({ remotePeerCount: 0 }), 2000);
    assert.equal(host.getStats().transport, 'solo');

    // Stage 2: Guest joins -> actively negotiating within first 6s -> 180ms
    host.syncPeers(['p_b']);
    guest.syncPeers(['p_a']);
    assert.equal(host.getRecommendedHttpIntervalMs({ remotePeerCount: 1 }), 180);

    // Even with explicit hasPendingSignals -> 180ms
    assert.equal(host.getRecommendedHttpIntervalMs({ remotePeerCount: 1, hasPendingSignals: true }), 180);

    // Complete handshake so all peers are open
    for (let r = 0; r < 4; r++) {
      await clock.flushMicrotasks();
      for (const s of sigs.splice(0)) {
        await host.handleSignal(s);
        await guest.handleSignal(s);
      }
    }

    // Stage 3: All remote peers open, steady gameplay -> 2500ms (>92% Spacefast reduction!)
    assert.equal(host.getRecommendedHttpIntervalMs({
      remotePeerCount: 1,
      hasPendingSignals: false,
      hasPendingDurableWrites: false,
      hasPendingUnconnectedEvents: false
    }), 2500);

    // Stage 4: All remote peers open, durable MySQL write pending -> 750ms
    assert.equal(host.getRecommendedHttpIntervalMs({
      remotePeerCount: 1,
      hasPendingSignals: false,
      hasPendingDurableWrites: true,
      hasPendingUnconnectedEvents: false
    }), 750);

    // Stage 5: A second peer joins behind strict NAT and enters fallback -> 200ms (hybrid mode!)
    host.syncPeers(['p_b', 'p_c_nat']);
    // Within first 6s, p_c_nat is actively negotiating -> 180ms
    assert.equal(host.getRecommendedHttpIntervalMs({ remotePeerCount: 2 }), 180);
    // Past 6s connecting without completing -> 200ms
    await clock.advance(6500);
    assert.equal(host.getRecommendedHttpIntervalMs({ remotePeerCount: 2 }), 200);

    // Force p_c_nat into fallback -> 200ms, while p_b STILL stays open & receives 25Hz UDP!
    host._enterFallback(host._peers.get('p_c_nat'), 'strict_nat');
    assert.equal(host.getStats().transport, 'hybrid');
    assert.equal(host.getStats().connectedPeers, 1);
    assert.equal(host.getStats().totalPeers, 2);
    assert.equal(host.getRecommendedHttpIntervalMs({ remotePeerCount: 2 }), 200);

    // Verify p_b still gets UDP transforms in hybrid mode
    const txRes = host.sendTransform({ pos: [1, 2, 3] }, { force: true });
    assert.equal(txRes.sent, 1, 'Open P2P peer still receives 25Hz UDP while another peer is on HTTP fallback');

    // When p_c_nat leaves, interval smoothly returns to 2500ms
    host.syncPeers(['p_b']);
    assert.equal(host.getStats().transport, 'p2p');
    assert.equal(host.getRecommendedHttpIntervalMs({ remotePeerCount: 1 }), 2500);

    host.destroy();
    guest.destroy();
  });

  // 8. Disconnect grace (<4s recovery) vs sustained disconnect/failure 3x backoff retry -> fallback
  await test('8. Transient disconnect grace (<4s) & 3x exponential retry backoff -> HTTP fallback', async () => {
    const clock = createVirtualClock();
    const netMock = createMockWebRTCNetwork();
    const sigs = [];
    const peerEvents = [];

    const a = new MPWebRTCFastPath({
      localPeerId: 'p_a',
      disconnectGraceMs: 4000,
      connectTimeoutMs: 10000,
      maxRetries: 3,
      retryBaseMs: 1000,
      RTCPeerConnection: netMock.MockRTCPeerConnection,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      setInterval: clock.setInterval,
      clearInterval: clock.clearInterval,
      onSignal: (s) => sigs.push(s),
      onPeerState: (pid, st, info) => peerEvents.push({ pid, st, info })
    });
    const b = new MPWebRTCFastPath({
      localPeerId: 'p_b',
      RTCPeerConnection: netMock.MockRTCPeerConnection,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      setInterval: clock.setInterval,
      clearInterval: clock.clearInterval,
      onSignal: (s) => sigs.push(s)
    });

    a.syncPeers(['p_b']);
    b.syncPeers(['p_a']);
    for (let r = 0; r < 4; r++) {
      await clock.flushMicrotasks();
      for (const s of sigs.splice(0)) {
        await a.handleSignal(s);
        await b.handleSignal(s);
      }
    }
    assert.equal(a.getPeerState('p_b'), 'open');

    // Transient disconnect lasting 2.5s (<4s) recovers cleanly with 0 retries
    const pc1 = a._peers.get('p_b').pc;
    pc1._setStates('disconnected', 'disconnected');
    assert.equal(a.getPeerState('p_b'), 'disconnected');
    await clock.advance(2500);
    pc1._setStates('connected', 'connected');
    assert.equal(a.getPeerState('p_b'), 'open');
    assert.equal(a.getStats().peerStats.p_b.retries, 0);

    // Sustained disconnect >4s triggers retry #1 (1s backoff -> ICE restart), then 2 more failures -> fallback
    pc1._setStates('disconnected', 'disconnected');
    await clock.advance(4000); // Grace expires -> schedules retry #1 (1000ms)
    assert.equal(a.getStats().peerStats.p_b.retries, 1);

    await clock.advance(1000); // Retry #1 fires (ICE restart)
    assert.equal(a.getPeerState('p_b'), 'connecting');
    assert.equal(a._peers.get('p_b').pc.iceRestartOffers, 1);

    // Fail ICE again -> schedules retry #2 (2000ms)
    a._peers.get('p_b').pc._setStates('failed', 'failed');
    assert.equal(a.getStats().peerStats.p_b.retries, 2);
    await clock.advance(2000); // Retry #2 fires (full PC rebuild)
    assert.equal(a.getPeerState('p_b'), 'connecting');

    // Fail ICE again -> schedules retry #3 (4000ms)
    a._peers.get('p_b').pc._setStates('failed', 'failed');
    assert.equal(a.getStats().peerStats.p_b.retries, 3);
    await clock.advance(4000); // Retry #3 fires (full PC rebuild)
    assert.equal(a.getPeerState('p_b'), 'connecting');

    // Fail ICE after 3rd retry -> enters permanent HTTP fallback!
    a._peers.get('p_b').pc._setStates('failed', 'failed');
    assert.equal(a.getPeerState('p_b'), 'fallback');
    assert.equal(a._peers.get('p_b').pc, null, 'RTCPeerConnection must be closed and cleared in fallback');
    assert.equal(a.getStats().transport, 'http');
    assert.equal(a.getRecommendedHttpIntervalMs({ remotePeerCount: 1 }), 200);

    a.destroy();
    b.destroy();
  });

  // 9. Peer leave cleanup, host-migration mesh continuity & missing WebRTC graceful fallback
  await test('9. Peer leave cleanup, host-migration continuity & missing-RTCPeerConnection fallback', async () => {
    const clock = createVirtualClock();
    const netMock = createMockWebRTCNetwork();
    const sigs = [];
    const peerStates = [];

    const host = new MPWebRTCFastPath({
      localPeerId: 'p_1host',
      RTCPeerConnection: netMock.MockRTCPeerConnection,
      now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
      setInterval: clock.setInterval, clearInterval: clock.clearInterval,
      onSignal: (s) => sigs.push(s)
    });
    const g1 = new MPWebRTCFastPath({
      localPeerId: 'p_2guest',
      RTCPeerConnection: netMock.MockRTCPeerConnection,
      now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
      setInterval: clock.setInterval, clearInterval: clock.clearInterval,
      onSignal: (s) => sigs.push(s),
      onPeerState: (pid, st) => peerStates.push({ pid, st })
    });
    const g2 = new MPWebRTCFastPath({
      localPeerId: 'p_3guest',
      RTCPeerConnection: netMock.MockRTCPeerConnection,
      now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
      setInterval: clock.setInterval, clearInterval: clock.clearInterval,
      onSignal: (s) => sigs.push(s)
    });

    const allIds = ['p_1host', 'p_2guest', 'p_3guest'];
    host.syncPeers(allIds);
    g1.syncPeers(allIds);
    g2.syncPeers(allIds);
    for (let r = 0; r < 6; r++) {
      await clock.flushMicrotasks();
      for (const s of sigs.splice(0)) {
        await host.handleSignal(s);
        await g1.handleSignal(s);
        await g2.handleSignal(s);
      }
    }

    const g1ToHostPc = g1._peers.get('p_1host').pc;
    const g1ToG2Pc = g1._peers.get('p_3guest').pc;
    assert.equal(g1ToHostPc.closed, false);
    assert.equal(g1ToG2Pc.closed, false);

    // Host leaves room -> host migration happens on V2 server; remaining peers syncPeers without host
    host.destroy();
    g1.syncPeers(['p_2guest', 'p_3guest']);
    g2.syncPeers(['p_2guest', 'p_3guest']);

    assert.equal(g1ToHostPc.closed, true, 'Departed host PC must be closed');
    assert.equal(g1.getPeerState('p_1host'), null, 'Departed host must be removed from map');
    assert.equal(g1ToG2Pc.closed, false, 'Remaining peer-to-peer connection must stay open during host migration!');
    assert.equal(g1.getStats().transport, 'p2p');
    assert.equal(g1.getStats().connectedPeers, 1);
    assert.ok(peerStates.some((e) => e.pid === 'p_1host' && e.st === 'closed'));

    // Destroy is idempotent
    g1.destroy();
    g1.destroy();
    g2.destroy();
    assert.equal(clock.activeTimerCount(), 0);

    // Environment without RTCPeerConnection degrades directly to HTTP fallback
    const noRtc = new MPWebRTCFastPath({
      localPeerId: 'p_no_rtc',
      RTCPeerConnection: null,
      now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout
    });
    // Force null in case global RTCPeerConnection exists in Node
    noRtc._RTCPeerConnection = null;
    noRtc.syncPeers(['p_other']);
    assert.equal(noRtc.getPeerState('p_other'), 'fallback');
    assert.equal(noRtc.getStats().transport, 'http');
    assert.equal(noRtc.getRecommendedHttpIntervalMs({ remotePeerCount: 1 }), 200);
    noRtc.destroy();
  });

  // 10. Ping/pong RTT EWMA telemetry & onStatsChange transitions
  await test('10. Ping/pong 2s RTT EWMA computation & onStatsChange HUD telemetry', async () => {
    const clock = createVirtualClock(50000);
    const netMock = createMockWebRTCNetwork();
    const sigs = [];
    const statsHistory = [];

    const a = new MPWebRTCFastPath({
      localPeerId: 'p_a',
      pingIntervalMs: 2000,
      RTCPeerConnection: netMock.MockRTCPeerConnection,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      setInterval: clock.setInterval,
      clearInterval: clock.clearInterval,
      onSignal: (s) => sigs.push(s),
      onStatsChange: (st) => statsHistory.push(st)
    });
    const b = new MPWebRTCFastPath({
      localPeerId: 'p_b',
      pingIntervalMs: 2000,
      RTCPeerConnection: netMock.MockRTCPeerConnection,
      now: clock.now,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      setInterval: clock.setInterval,
      clearInterval: clock.clearInterval,
      onSignal: (s) => sigs.push(s)
    });

    a.syncPeers(['p_b']);
    b.syncPeers(['p_a']);
    for (let r = 0; r < 4; r++) {
      await clock.flushMicrotasks();
      for (const s of sigs.splice(0)) {
        await a.handleSignal(s);
        await b.handleSignal(s);
      }
    }

    assert.ok(statsHistory.some((s) => s.transport === 'http'), 'Should emit http while connecting');
    assert.ok(statsHistory.some((s) => s.transport === 'p2p'), 'Should emit p2p once connected');

    // Simulate realistic RTT samples via pong responses: first 30ms, then 50ms -> EWMA = 30*0.7 + 50*0.3 = 36ms
    const peerObj = a._peers.get('p_b');
    peerObj.rttMs = null; // reset initial 0ms synchronous mock ping
    const t0 = clock.now();
    clock.setNow(t0 + 30);
    peerObj.fastChannel.onmessage({ data: JSON.stringify({ t: 'pong', id: 10, ts: t0 }) });
    assert.equal(a.getStats().avgRttMs, 30);
    assert.equal(a.getHudLabel(), 'P2P 30ms');

    const t1 = clock.now();
    clock.setNow(t1 + 50);
    peerObj.fastChannel.onmessage({ data: JSON.stringify({ t: 'pong', id: 11, ts: t1 }) });
    assert.equal(a.getStats().avgRttMs, 36);
    assert.equal(a.getHudLabel(), 'P2P 36ms');

    // Verify 2s periodic ping timer fires automatically
    const prevPingSeq = peerObj.pingSeq;
    await clock.advance(2000);
    assert.ok(peerObj.pingSeq > prevPingSeq, 'Periodic 2s ping probe must fire on ov-fast');

    a.destroy();
    b.destroy();
  });

  // 11. V2 server event envelope signaling & custom/empty iceServers config
  await test('11. V2 server event envelope signaling (senderId/targetId/payload) & custom iceServers', async () => {
    const clock = createVirtualClock();
    const netMock = createMockWebRTCNetwork();
    const rawSigs = [];

    const a = new MPWebRTCFastPath({
      localPeerId: 'p_1',
      iceServers: [],
      RTCPeerConnection: netMock.MockRTCPeerConnection,
      now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
      setInterval: clock.setInterval, clearInterval: clock.clearInterval,
      onSignal: (s) => rawSigs.push(s)
    });
    const b = new MPWebRTCFastPath({
      localPeerId: 'p_2',
      iceServers: [{ urls: 'stun:custom.example.invalid:3478' }],
      RTCPeerConnection: netMock.MockRTCPeerConnection,
      now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
      setInterval: clock.setInterval, clearInterval: clock.clearInterval,
      onSignal: (s) => rawSigs.push(s)
    });

    a.syncPeers(['p_2']);
    b.syncPeers(['p_1']);
    await clock.flushMicrotasks();

    assert.equal(a._peers.get('p_2').pc.config.iceServers.length, 0, 'Explicit empty iceServers must be preserved');
    assert.equal(b._peers.get('p_1').pc.config.iceServers[0].urls, 'stun:custom.example.invalid:3478');

    // Wrap signals in exact V2 /api/rooms/:code event row envelope format
    for (let round = 0; round < 4; round++) {
      await clock.flushMicrotasks();
      for (const sig of rawSigs.splice(0)) {
        const v2Row = {
          id: round + 1,
          seq: round + 1,
          type: sig.type,
          senderId: sig.from,
          senderName: sig.from,
          targetId: sig.to,
          payload: sig.sdp ? { sdp: sig.sdp } : { candidates: sig.candidates },
          createdAt: clock.now()
        };
        await a.handleSignal(v2Row);
        await b.handleSignal(v2Row);
      }
    }
    assert.equal(a.getStats().transport, 'p2p');
    assert.equal(b.getStats().transport, 'p2p');

    a.destroy();
    b.destroy();
  });

  // 12. Real Chromium RTCPeerConnection Loopback Test
  await test('12. Real Chromium browser RTCPeerConnection loopback (bidirectional ov-fast + ov-rel + ping/pong)', async () => {
    const chromeBin = findChromeBinary();
    if (!chromeBin) {
      console.log('        (skipped: no headless Chrome/Chromium binary available)');
      return;
    }

    const res = await runChromiumLoopbackTest(chromeBin);
    assert.equal(res.ok, true, `Browser loopback failed: ${JSON.stringify(res)}`);
    assert.equal(res.hostStats.transport, 'p2p');
    assert.equal(res.guestStats.transport, 'p2p');
    assert.equal(res.hostStats.connectedPeers, 1);
    assert.equal(res.guestStats.connectedPeers, 1);
    assert.equal(res.guestReceivedTransforms.length >= 2, true, 'Guest should receive real ov-fast transforms');
    assert.deepEqual(res.guestReceivedTransforms[0].pos, [12, 68, -5]);
    assert.equal(res.guestReceivedTransforms[0].held, 'netherite_pickaxe');
    assert.equal(res.guestReceivedRel.length, 2, 'Guest should receive block + chat over real ov-rel');
    assert.equal(res.guestReceivedRel[0].kind, 'block');
    assert.equal(res.guestReceivedRel[0].data.id, 57);
    assert.equal(res.guestReceivedRel[1].kind, 'chat');
    assert.equal(res.guestReceivedRel[1].data.text, 'real webrtc loopback!');
    assert.equal(res.hostReceivedRel.length, 1, 'Host should also receive guest reliable event over real ov-rel');
    assert.equal(res.hostReceivedRel[0].kind, 'combat');
    assert.equal(res.hostReceivedRel[0].data.damage, 6);
    assert.equal(res.dedupeBlockedHttpEcho, true, 'HTTP echo of P2P block eid must be deduped');
    assert.equal(res.staleTransformDropped, true, 'Stale seq transform must be dropped');
    assert.equal(typeof res.hostStats.avgRttMs, 'number', 'Real ping/pong must produce numeric RTT');
    assert.ok(res.hostStats.avgRttMs >= 0 && res.hostStats.avgRttMs < 5000);
    assert.equal(res.httpSteadyIntervalMs, 2500);
    assert.equal(res.httpDurableIntervalMs, 750);
    assert.equal(res.pageErrors.length, 0, `Unexpected page errors: ${res.pageErrors.join('; ')}`);
  });

  console.log(`\nResults: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

// ===========================================================================
// Headless Chromium CDP Loopback Helper
// ===========================================================================
function findChromeBinary() {
  const candidates = [
    process.env.CHROME_BIN,
    'google-chrome',
    'google-chrome-stable',
    'chromium',
    'chromium-browser',
    '/usr/local/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser'
  ].filter(Boolean);
  for (const bin of candidates) {
    try {
      execFileSync(bin, ['--version'], { stdio: ['ignore', 'pipe', 'pipe'], timeout: 4000 });
      return bin;
    } catch (_) {}
  }
  return null;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}

function httpGetJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => {
        try { resolve(JSON.parse(body)); } catch (e) { reject(e); }
      });
    }).on('error', reject);
  });
}

async function waitForCdpTarget(debugPort, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const list = await httpGetJson(`http://127.0.0.1:${debugPort}/json/list`);
      const page = Array.isArray(list) && list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page.webSocketDebuggerUrl;
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Timed out waiting for Chrome CDP target');
}

function createCdpClient(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let nextId = 1;
    const pending = new Map();
    const listeners = new Map();

    ws.addEventListener('open', () => {
      resolve({
        send(method, params = {}) {
          const id = nextId++;
          return new Promise((res, rej) => {
            pending.set(id, { res, rej });
            ws.send(JSON.stringify({ id, method, params }));
          });
        },
        on(method, fn) {
          if (!listeners.has(method)) listeners.set(method, []);
          listeners.get(method).push(fn);
        },
        close() {
          try { ws.close(); } catch (_) {}
        }
      });
    });

    ws.addEventListener('error', (err) => reject(err));
    ws.addEventListener('message', (ev) => {
      let msg;
      try { msg = JSON.parse(String(ev.data)); } catch (_) { return; }
      if (msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message || JSON.stringify(msg.error)));
        else res(msg.result);
      } else if (msg.method && listeners.has(msg.method)) {
        for (const fn of listeners.get(msg.method)) fn(msg.params);
      }
    });
  });
}

async function runChromiumLoopbackTest(chromeBin) {
  const moduleCode = fs.readFileSync(MODULE_PATH, 'utf8');
  const httpPort = await getFreePort();
  const debugPort = await getFreePort();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ov-rtc-test-'));

  const html = `<!doctype html><html><head><meta charset="utf-8"></head><body>
    <script src="/mp_webrtc_fastpath.js"></script>
  </body></html>`;

  const server = http.createServer((req, res) => {
    if (req.url === '/mp_webrtc_fastpath.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(moduleCode);
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  });

  await new Promise((r) => server.listen(httpPort, '127.0.0.1', r));

  const chrome = spawn(chromeBin, [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--allow-loopback-in-peer-connection',
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${userDataDir}`,
    `http://127.0.0.1:${httpPort}/`
  ], { stdio: 'ignore' });

  let cdp = null;
  const pageErrors = [];
  try {
    const wsUrl = await waitForCdpTarget(debugPort);
    cdp = await createCdpClient(wsUrl);
    await cdp.send('Runtime.enable');
    cdp.on('Runtime.exceptionThrown', (params) => {
      pageErrors.push(params.exceptionDetails && params.exceptionDetails.text ? params.exceptionDetails.text : 'exception');
    });

    // Wait for script to load
    const expr = `(async () => {
      const waitUntil = async (fn, ms = 10000) => {
        const end = Date.now() + ms;
        while (Date.now() < end) {
          if (fn()) return true;
          await new Promise(r => setTimeout(r, 25));
        }
        return false;
      };

      const loaded = await waitUntil(() => Boolean(window.MC && window.MC.MPWebRTCFastPath), 5000);
      if (!loaded) return { ok: false, error: 'MPWebRTCFastPath did not load' };

      const FastPath = window.MC.MPWebRTCFastPath;
      const guestReceivedTransforms = [];
      const guestReceivedRel = [];
      const hostReceivedRel = [];

      let host = null;
      let guest = null;

      host = new FastPath({
        localPeerId: 'p_host_real',
        iceServers: [],
        iceBatchWindowMs: 25,
        onSignal: (sig) => {
          if (guest) guest.handleSignal(sig);
        },
        onReliableEvent: (_pid, ev) => hostReceivedRel.push(ev)
      });

      guest = new FastPath({
        localPeerId: 'p_guest_real',
        iceServers: [],
        iceBatchWindowMs: 25,
        onSignal: (sig) => {
          if (host) host.handleSignal(sig);
        },
        onTransform: (_pid, tx) => guestReceivedTransforms.push(tx),
        onReliableEvent: (_pid, ev) => guestReceivedRel.push(ev)
      });

      host.syncPeers(['p_guest_real']);
      guest.syncPeers(['p_host_real']);

      const connected = await waitUntil(
        () => host.getStats().transport === 'p2p' && guest.getStats().transport === 'p2p',
        10000
      );
      if (!connected) {
        return { ok: false, error: 'WebRTC loopback did not reach p2p', host: host.getStats(), guest: guest.getStats() };
      }

      // Send 2 transforms spaced 45ms apart over real ov-fast
      host.sendTransform({
        pos: [12, 68, -5], yaw: 0.5, pitch: -0.1, crouch: false, swing: 1,
        held: 'netherite_pickaxe', offhand: 'torch', hp: 20, hurt: 0, burning: false, gamemode: 'survival'
      });
      await new Promise(r => setTimeout(r, 50));
      host.sendTransform({
        pos: [13, 68, -5], yaw: 0.6, pitch: -0.1, crouch: true, swing: 0,
        held: 'netherite_pickaxe', offhand: 'torch', hp: 20, hurt: 0, burning: false, gamemode: 'survival'
      });

      // Send reliable block + chat over real ov-rel (host->guest) & combat (guest->host)
      const blkRes = host.sendReliable('block', { dim: 'overworld', x: 12, y: 67, z: -5, id: 57, meta: 0 });
      host.sendReliable('chat', { name: 'Host', text: 'real webrtc loopback!' });
      guest.sendReliable('combat', { targetId: 'p_host_real', damage: 6 });

      const gotData = await waitUntil(
        () => guestReceivedTransforms.length >= 2 && guestReceivedRel.length >= 2 && hostReceivedRel.length >= 1 && host.getStats().avgRttMs !== null,
        5000
      );
      if (!gotData) {
        return {
          ok: false,
          error: 'Timed out waiting for real channel data/RTT',
          txCount: guestReceivedTransforms.length,
          relCount: guestReceivedRel.length,
          host: host.getStats()
        };
      }

      // Verify stale transform seq drop on guest
      const countBeforeStale = guestReceivedTransforms.length;
      const gPeer = guest._peers.get('p_host_real');
      gPeer.fastChannel.onmessage({ data: JSON.stringify({ t: 'tx', seq: 1, pos: [0, 0, 0], ts: Date.now() }) });
      const staleTransformDropped = guestReceivedTransforms.length === countBeforeStale;

      const dedupeBlockedHttpEcho = guest.isDuplicate(blkRes.eid);
      const httpSteadyIntervalMs = host.getRecommendedHttpIntervalMs({ remotePeerCount: 1 });
      const httpDurableIntervalMs = host.getRecommendedHttpIntervalMs({ remotePeerCount: 1, hasPendingDurableWrites: true });
      const hostStats = host.getStats();
      const guestStats = guest.getStats();

      host.destroy();
      guest.destroy();

      return {
        ok: true,
        hostStats,
        guestStats,
        guestReceivedTransforms,
        guestReceivedRel,
        hostReceivedRel,
        dedupeBlockedHttpEcho,
        staleTransformDropped,
        httpSteadyIntervalMs,
        httpDurableIntervalMs
      };
    })()`;

    const evalRes = await cdp.send('Runtime.evaluate', {
      expression: expr,
      awaitPromise: true,
      returnByValue: true
    });
    if (evalRes && evalRes.exceptionDetails) {
      return {
        ok: false,
        error: evalRes.exceptionDetails.text || 'Runtime.evaluate exception',
        detail: evalRes.exceptionDetails,
        pageErrors
      };
    }
    const val = (evalRes && evalRes.result && evalRes.result.value) || {
      ok: false,
      error: 'No value returned',
      rawResult: evalRes && evalRes.result
    };
    val.pageErrors = pageErrors;
    return val;
  } finally {
    if (cdp) cdp.close();
    try { chrome.kill('SIGKILL'); } catch (_) {}
    await new Promise((r) => server.close(r));
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (_) {}
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
