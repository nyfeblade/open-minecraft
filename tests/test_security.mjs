#!/usr/bin/env node
/**
 * OpenVoxel v4 — Comprehensive Defensive Security Regression Test Suite
 *
 * Verifies all security hardening controls from docs/security-audit.md:
 *  1. Strict CORS allowlist, CSRF Origin/Sec-Fetch-Site checks, security headers & 413 body caps
 *  2. Auth hardening (rate limits, proxy-aware Secure cookie, starter balance clamping, generic 500s)
 *  3. Room session token auth (hostToken/peerToken, anti-takeover, stripped tokenHash, relay caps)
 *  4. Gallery XSS validation, auth-only publish, like deduplication & client swatch/size sanitization
 *  5. Leaderboard first-post delta bounds, guest overwrite protection & Profile delta/privacy/block guards
 *  6. Messaging read-only GET, explicit POST mark_read, block severs friends, no blockedMe leak, homoglyphs
 *  7. Cloud Worlds generic 403, future timestamp clamping, RLE bomb & prototype-pollution protection
 *  8. Client Multiplayer hardening (host_migrate/welcome/block/chat/dm/cosmetics/chunk caps)
 *  9. Client auth token memory-only storage, hashed offline passwords, SkinStudio/UI SVG rejection,
 *     localhost-gated debug API, Referrer-Policy, #hud-top-left preservation & build.mjs CSP injection
 *
 * Usage: node tests/test_security.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

import * as authFn from '../functions/api/auth.js';
import * as profileFn from '../functions/api/profile.js';
import * as galleryFn from '../functions/api/gallery.js';
import * as leaderboardFn from '../functions/api/leaderboard.js';
import * as messagesFn from '../functions/api/messages.js';
import * as roomsFn from '../functions/api/rooms.js';
import * as roomCodeFn from '../functions/api/rooms/[code].js';
import * as worldsFn from '../functions/api/worlds.js';
import * as worldIdFn from '../functions/api/worlds/[id].js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');

// =============================================================================
// Unified In-Memory MySQL-Compatible D1 Mock covering all ov_* tables
// =============================================================================

function createUnifiedMockDB() {
  const tables = {
    ov_users: [],
    ov_sessions: [],
    ov_friends: [],
    ov_gallery: [],
    ov_gallery_likes: [],
    ov_leaderboard: [],
    ov_direct_messages: [],
    ov_blocked_users: [],
    ov_rooms: [],
    ov_room_players: [],
    ov_room_blocks: [],
    ov_room_events: [],
    ov_room_signals: [],
    ov_worlds: []
  };
  let nextRoomEventId = 1;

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
        const results = executeSelect(sql, params);
        return { results };
      },
      async run() {
        return executeWrite(sql, params);
      }
    };
    return stmt;
  }

  function executeSelect(sql, p) {
    // ov_sessions by token_hash
    if (/FROM ov_sessions WHERE token_hash = \?/i.test(sql)) {
      return tables.ov_sessions.filter((r) => r.token_hash === p[0]).map((r) => ({ ...r }));
    }
    // ov_sessions JOIN ov_users
    if (/FROM ov_sessions s JOIN ov_users u ON u\.id = s\.user_id WHERE s\.token_hash = \?/i.test(sql)) {
      const s = tables.ov_sessions.find((r) => r.token_hash === p[0]);
      if (!s) return [];
      const u = tables.ov_users.find((r) => r.id === s.user_id);
      if (!u) return [];
      return [{ ...u, expires_at: s.expires_at }];
    }
    // ov_users by username_lower
    if (/FROM ov_users WHERE username_lower = \?/i.test(sql)) {
      return tables.ov_users.filter((r) => r.username_lower === p[0]).map((r) => ({ ...r }));
    }
    // ov_users by friend_code
    if (/FROM ov_users WHERE friend_code = \?/i.test(sql)) {
      return tables.ov_users.filter((r) => r.friend_code === p[0]).map((r) => ({ ...r }));
    }
    // ov_users by id
    if (/FROM ov_users WHERE id = \?/i.test(sql)) {
      return tables.ov_users.filter((r) => r.id === p[0]).map((r) => ({ ...r }));
    }
    // ov_users search (messages ?search=)
    if (/FROM ov_users WHERE id != \? AND \(username_lower LIKE \? OR friend_code LIKE \?\)/i.test(sql)) {
      const myId = p[0];
      const uPat = String(p[1]).replace(/%/g, '').toLowerCase();
      const cPat = String(p[2]).replace(/%/g, '').toUpperCase();
      return tables.ov_users
        .filter((r) => r.id !== myId && (r.username_lower.includes(uPat) || String(r.friend_code || '').toUpperCase().includes(cPat)))
        .map((r) => ({ ...r }));
    }
    if (/FROM ov_users WHERE id != \? ORDER BY last_seen_at DESC/i.test(sql)) {
      return tables.ov_users
        .filter((r) => r.id !== p[0])
        .sort((a, b) => (b.last_seen_at || 0) - (a.last_seen_at || 0))
        .map((r) => ({ ...r }));
    }
    if (/FROM ov_users ORDER BY last_seen_at DESC/i.test(sql)) {
      return tables.ov_users
        .slice()
        .sort((a, b) => (b.last_seen_at || 0) - (a.last_seen_at || 0))
        .map((r) => ({ ...r }));
    }
    // ov_friends check
    if (/FROM ov_friends WHERE user_id = \? AND friend_id = \?/i.test(sql)) {
      return tables.ov_friends.filter((r) => r.user_id === p[0] && r.friend_id === p[1]).map((r) => ({ ...r }));
    }
    if (/FROM ov_friends WHERE user_id = \?/i.test(sql)) {
      return tables.ov_friends.filter((r) => r.user_id === p[0]).map((r) => ({ ...r }));
    }
    // ov_blocked_users
    if (/FROM ov_blocked_users WHERE \(user_id = \? AND blocked_user_id = \?\) OR \(user_id = \? AND blocked_user_id = \?\)/i.test(sql)) {
      return tables.ov_blocked_users
        .filter((r) => (r.user_id === p[0] && r.blocked_user_id === p[1]) || (r.user_id === p[2] && r.blocked_user_id === p[3]))
        .map((r) => ({ ...r }));
    }
    if (/FROM ov_blocked_users WHERE user_id = \? AND blocked_user_id = \?/i.test(sql)) {
      return tables.ov_blocked_users
        .filter((r) => r.user_id === p[0] && r.blocked_user_id === p[1])
        .map((r) => ({ ...r }));
    }
    if (/FROM ov_blocked_users WHERE blocked_user_id = \?/i.test(sql)) {
      return tables.ov_blocked_users.filter((r) => r.blocked_user_id === p[0]).map((r) => ({ ...r }));
    }
    if (/FROM ov_blocked_users b JOIN ov_users u ON u\.id = b\.blocked_user_id WHERE b\.user_id = \?/i.test(sql)) {
      return tables.ov_blocked_users
        .filter((b) => b.user_id === p[0])
        .map((b) => {
          const u = tables.ov_users.find((x) => x.id === b.blocked_user_id);
          return u ? { blocked_user_id: b.blocked_user_id, created_at: b.created_at, username: u.username, friend_code: u.friend_code } : null;
        })
        .filter(Boolean);
    }
    // ov_direct_messages
    if (/FROM ov_direct_messages WHERE \(sender_id = \? AND recipient_id = \?\) OR \(sender_id = \? AND recipient_id = \?\)/i.test(sql)) {
      const rows = tables.ov_direct_messages
        .filter((r) => (r.sender_id === p[0] && r.recipient_id === p[1]) || (r.sender_id === p[2] && r.recipient_id === p[3]))
        .sort((a, b) => (b.created_at || 0) - (a.created_at || 0))
        .slice(0, 100);
      return rows.map((r) => ({ ...r }));
    }
    if (/FROM ov_direct_messages WHERE sender_id = \? OR recipient_id = \?/i.test(sql)) {
      return tables.ov_direct_messages
        .filter((r) => r.sender_id === p[0] || r.recipient_id === p[1])
        .sort((a, b) => (b.created_at || 0) - (a.created_at || 0))
        .map((r) => ({ ...r }));
    }
    if (/SELECT COUNT\(\*\) AS cnt FROM ov_direct_messages WHERE sender_id = \? AND created_at > \?/i.test(sql)) {
      const cnt = tables.ov_direct_messages.filter((r) => r.sender_id === p[0] && r.created_at > p[1]).length;
      return [{ cnt }];
    }
    // ov_gallery
    if (/SELECT COUNT\(\*\) AS cnt FROM ov_gallery/i.test(sql)) {
      return [{ cnt: tables.ov_gallery.length }];
    }
    if (/FROM ov_gallery WHERE id = \?/i.test(sql)) {
      return tables.ov_gallery.filter((r) => r.id === p[0]).map((r) => ({ ...r }));
    }
    if (/FROM ov_gallery\b/i.test(sql)) {
      return tables.ov_gallery.map((r) => ({ ...r }));
    }
    // ov_gallery_likes
    if (/FROM ov_gallery_likes WHERE item_id = \? AND actor_key = \?/i.test(sql)) {
      return tables.ov_gallery_likes.filter((r) => r.item_id === p[0] && r.actor_key === p[1]).map((r) => ({ ...r }));
    }
    // ov_leaderboard
    if (/FROM ov_leaderboard WHERE player_key = \?/i.test(sql)) {
      return tables.ov_leaderboard.filter((r) => r.player_key === p[0]).map((r) => ({ ...r }));
    }
    if (/FROM ov_leaderboard WHERE username = \?/i.test(sql)) {
      return tables.ov_leaderboard.filter((r) => r.username === p[0]).map((r) => ({ ...r }));
    }
    if (/FROM ov_leaderboard\b/i.test(sql)) {
      return tables.ov_leaderboard.map((r) => ({ ...r }));
    }
    // ov_rooms
    if (/FROM ov_rooms WHERE code = \?/i.test(sql)) {
      return tables.ov_rooms.filter((r) => r.code === p[0]).map((r) => ({ ...r }));
    }
    if (/FROM ov_rooms\b/i.test(sql)) {
      let rows = tables.ov_rooms.slice();
      if (/is_public = 1/i.test(sql)) rows = rows.filter((r) => Number(r.is_public) === 1);
      if (/visibility = 'friends'/i.test(sql)) rows = rows.filter((r) => r.visibility === 'friends');
      if (/owner_user_id = \?/i.test(sql)) rows = rows.filter((r) => r.owner_user_id === p[0]);
      if (/host_user_id = \?/i.test(sql)) rows = rows.filter((r) => r.host_user_id === p[0]);
      return rows.map((r) => ({ ...r }));
    }
    // ov_room_players
    if (/FROM ov_room_players WHERE room_code = \?/i.test(sql)) {
      return tables.ov_room_players
        .filter((r) => r.room_code === p[0])
        .sort((a, b) => (a.joined_at || 0) - (b.joined_at || 0))
        .map((r) => ({ ...r }));
    }
    // ov_room_blocks
    if (/FROM ov_room_blocks WHERE room_code = \?/i.test(sql)) {
      let rows = tables.ov_room_blocks.filter((r) => r.room_code === p[0]);
      if (/seq > \?/i.test(sql)) rows = rows.filter((r) => Number(r.seq) > Number(p[1]));
      return rows.sort((a, b) => Number(a.seq) - Number(b.seq)).map((r) => ({ ...r }));
    }
    // ov_room_events
    if (/FROM ov_room_events WHERE room_code = \?/i.test(sql)) {
      let rows = tables.ov_room_events.filter((r) => r.room_code === p[0]);
      if (/seq > \?/i.test(sql)) rows = rows.filter((r) => Number(r.seq) > Number(p[1]));
      if (/ORDER BY seq DESC/i.test(sql)) rows.sort((a, b) => Number(b.seq) - Number(a.seq));
      else rows.sort((a, b) => Number(a.seq) - Number(b.seq));
      return rows.map((r) => ({ ...r }));
    }
    // ov_room_signals
    if (/FROM ov_room_signals WHERE room_code = \?/i.test(sql)) {
      const code = p[0];
      const peerId = p[1];
      const since = p.length >= 3 ? Number(p[2]) : 0;
      return tables.ov_room_signals
        .filter((r) => r.room_code === code && (r.to_peer_id === peerId || r.to_peer_id === '*') && r.from_peer_id !== peerId && r.id > since)
        .sort((a, b) => a.id - b.id)
        .map((r) => ({ ...r }));
    }
    // ov_worlds
    if (/SELECT COUNT\(\*\) AS cnt FROM ov_worlds WHERE user_id = \?/i.test(sql)) {
      return [{ cnt: tables.ov_worlds.filter((r) => r.user_id === p[0]).length }];
    }
    if (/FROM ov_worlds WHERE id = \? AND user_id = \?/i.test(sql)) {
      return tables.ov_worlds.filter((r) => r.id === p[0] && r.user_id === p[1]).map((r) => ({ ...r }));
    }
    if (/FROM ov_worlds WHERE id = \?/i.test(sql)) {
      return tables.ov_worlds.filter((r) => r.id === p[0]).map((r) => ({ ...r }));
    }
    if (/FROM ov_worlds WHERE user_id = \?/i.test(sql)) {
      return tables.ov_worlds.filter((r) => r.user_id === p[0]).map((r) => ({ ...r }));
    }
    return [];
  }

  let nextSignalId = 1;

  function executeWrite(sql, p) {
    if (/^CREATE TABLE/i.test(sql) || /^CREATE INDEX/i.test(sql) || /^ALTER TABLE/i.test(sql)) {
      return { success: true, meta: { changes: 0 } };
    }
    // ov_users
    if (/^INSERT INTO ov_users\b/i.test(sql)) {
      if (tables.ov_users.some((r) => r.username_lower === p[2])) {
        throw new Error('Duplicate entry for key username_lower');
      }
      tables.ov_users.push({
        id: p[0], username: p[1], username_lower: p[2], password_hash: p[3], password_salt: p[4],
        friend_code: p[5], bio: p[6], avatar_skin: p[7], coins: p[8], xp: p[9],
        cosmetics_json: p[10], stats_json: p[11], current_room: p[12],
        last_seen_at: p[13], created_at: p[14], updated_at: p[15]
      });
      return { success: true, meta: { changes: 1 } };
    }
    if (/^UPDATE ov_users SET last_seen_at = \?, updated_at = \? WHERE id = \?/i.test(sql)) {
      const u = tables.ov_users.find((r) => r.id === p[2]);
      if (u) { u.last_seen_at = p[0]; u.updated_at = p[1]; }
      return { success: true, meta: { changes: u ? 1 : 0 } };
    }
    if (/^UPDATE ov_users SET bio = \?, avatar_skin = \?, coins = \?, xp = \?, cosmetics_json = \?, stats_json = \?, current_room = \?, last_seen_at = \?, updated_at = \? WHERE id = \?/i.test(sql)) {
      const u = tables.ov_users.find((r) => r.id === p[9]);
      if (u) {
        u.bio = p[0]; u.avatar_skin = p[1]; u.coins = p[2]; u.xp = p[3];
        u.cosmetics_json = p[4]; u.stats_json = p[5]; u.current_room = p[6];
        u.last_seen_at = p[7]; u.updated_at = p[8];
      }
      return { success: true, meta: { changes: u ? 1 : 0 } };
    }
    // ov_sessions (columns: token_hash, user_id, expires_at, created_at)
    if (/^INSERT INTO ov_sessions\b/i.test(sql)) {
      tables.ov_sessions.push({ token_hash: p[0], user_id: p[1], expires_at: p[2], created_at: p[3] });
      return { success: true, meta: { changes: 1 } };
    }
    if (/^DELETE FROM ov_sessions WHERE token_hash = \?/i.test(sql)) {
      const before = tables.ov_sessions.length;
      tables.ov_sessions = tables.ov_sessions.filter((r) => r.token_hash !== p[0]);
      return { success: true, meta: { changes: before - tables.ov_sessions.length } };
    }
    if (/^DELETE FROM ov_sessions WHERE expires_at < \?/i.test(sql)) {
      const before = tables.ov_sessions.length;
      tables.ov_sessions = tables.ov_sessions.filter((r) => r.expires_at >= p[0]);
      return { success: true, meta: { changes: before - tables.ov_sessions.length } };
    }
    // ov_friends
    if (/^INSERT INTO ov_friends\b/i.test(sql)) {
      const ex = tables.ov_friends.find((r) => r.user_id === p[0] && r.friend_id === p[1]);
      if (ex) ex.created_at = p[2];
      else tables.ov_friends.push({ user_id: p[0], friend_id: p[1], created_at: p[2] });
      return { success: true, meta: { changes: 1 } };
    }
    if (/^DELETE FROM ov_friends WHERE user_id = \? AND friend_id = \?/i.test(sql)) {
      const before = tables.ov_friends.length;
      tables.ov_friends = tables.ov_friends.filter((r) => !(r.user_id === p[0] && r.friend_id === p[1]));
      return { success: true, meta: { changes: before - tables.ov_friends.length } };
    }
    if (/^DELETE FROM ov_friends WHERE \(user_id = \? AND friend_id = \?\) OR \(user_id = \? AND friend_id = \?\)/i.test(sql)) {
      const before = tables.ov_friends.length;
      tables.ov_friends = tables.ov_friends.filter((r) => !((r.user_id === p[0] && r.friend_id === p[1]) || (r.user_id === p[2] && r.friend_id === p[3])));
      return { success: true, meta: { changes: before - tables.ov_friends.length } };
    }
    // ov_blocked_users
    if (/^INSERT INTO ov_blocked_users\b/i.test(sql)) {
      const ex = tables.ov_blocked_users.find((r) => r.user_id === p[0] && r.blocked_user_id === p[1]);
      if (ex) ex.created_at = p[2];
      else tables.ov_blocked_users.push({ user_id: p[0], blocked_user_id: p[1], created_at: p[2] });
      return { success: true, meta: { changes: 1 } };
    }
    if (/^DELETE FROM ov_blocked_users WHERE user_id = \? AND blocked_user_id = \?/i.test(sql)) {
      const before = tables.ov_blocked_users.length;
      tables.ov_blocked_users = tables.ov_blocked_users.filter((r) => !(r.user_id === p[0] && r.blocked_user_id === p[1]));
      return { success: true, meta: { changes: before - tables.ov_blocked_users.length } };
    }
    // ov_direct_messages (id, sender_id, sender_username, recipient_id, recipient_username, body, filtered, read_at, created_at)
    if (/^INSERT INTO ov_direct_messages\b/i.test(sql)) {
      tables.ov_direct_messages.push({
        id: p[0], sender_id: p[1], sender_username: p[2], recipient_id: p[3], recipient_username: p[4],
        body: p[5], filtered: p[6], read_at: p[7], created_at: p[8]
      });
      return { success: true, meta: { changes: 1 } };
    }
    if (/^UPDATE ov_direct_messages SET read_at = \? WHERE sender_id = \? AND recipient_id = \? AND read_at = 0/i.test(sql)) {
      let changes = 0;
      for (const m of tables.ov_direct_messages) {
        if (m.sender_id === p[1] && m.recipient_id === p[2] && m.read_at === 0) {
          m.read_at = p[0];
          changes++;
        }
      }
      return { success: true, meta: { changes } };
    }
    // ov_gallery (id, kind, title, description, author_id, author_name, payload_json, tags, likes=0, downloads=0, created_at)
    if (/^INSERT INTO ov_gallery\b/i.test(sql)) {
      const ex = tables.ov_gallery.find((r) => r.id === p[0]);
      if (!ex) {
        if (p.length === 9) {
          tables.ov_gallery.push({
            id: p[0], kind: p[1], title: p[2], description: p[3], author_id: p[4], author_name: p[5],
            payload_json: p[6], tags: p[7], likes: 0, downloads: 0, created_at: p[8]
          });
        } else {
          tables.ov_gallery.push({
            id: p[0], kind: p[1], title: p[2], description: p[3], author_id: p[4], author_name: p[5],
            payload_json: p[6], tags: p[7], likes: p[8] || 0, downloads: p[9] || 0, created_at: p[10] || Date.now()
          });
        }
      }
      return { success: true, meta: { changes: ex ? 0 : 1 } };
    }
    if (/^UPDATE ov_gallery SET likes = likes \+ 1 WHERE id = \?/i.test(sql)) {
      const it = tables.ov_gallery.find((r) => r.id === p[0]);
      if (it) it.likes = Number(it.likes || 0) + 1;
      return { success: true, meta: { changes: it ? 1 : 0 } };
    }
    if (/^UPDATE ov_gallery SET downloads = downloads \+ 1 WHERE id = \?/i.test(sql)) {
      const it = tables.ov_gallery.find((r) => r.id === p[0]);
      if (it) it.downloads = Number(it.downloads || 0) + 1;
      return { success: true, meta: { changes: it ? 1 : 0 } };
    }
    if (/^INSERT INTO ov_gallery_likes\b/i.test(sql)) {
      const ex = tables.ov_gallery_likes.find((r) => r.item_id === p[0] && r.actor_key === p[1]);
      if (!ex) tables.ov_gallery_likes.push({ item_id: p[0], actor_key: p[1], created_at: p[2] });
      return { success: true, meta: { changes: ex ? 0 : 1 } };
    }
    // ov_leaderboard (player_key, user_id, username, avatar_skin, xp, blocks_mined, mobs_slain, bosses_defeated, coins, minigame_wins, advancements, updated_at)
    if (/^INSERT INTO ov_leaderboard\b/i.test(sql)) {
      const row = {
        player_key: p[0], user_id: p[1], username: p[2], avatar_skin: p[3],
        xp: p[4], blocks_mined: p[5], mobs_slain: p[6], bosses_defeated: p[7],
        coins: p[8], minigame_wins: p[9], advancements: p[10], updated_at: p[11]
      };
      const idx = tables.ov_leaderboard.findIndex((r) => r.player_key === row.player_key);
      if (idx >= 0) tables.ov_leaderboard[idx] = row;
      else tables.ov_leaderboard.push(row);
      return { success: true, meta: { changes: 1 } };
    }
    // ov_rooms
    if (/^INSERT INTO ov_rooms\b/i.test(sql)) {
      const colMatch = sql.match(/^INSERT INTO ov_rooms\s*\(([^)]+)\)/i);
      const cols = colMatch ? colMatch[1].split(',').map((c) => c.trim()) : [];
      const row = {};
      cols.forEach((c, i) => { row[c] = p[i]; });
      tables.ov_rooms.push(row);
      return { success: true, meta: { changes: 1 } };
    }
    if (/^UPDATE ov_rooms SET\b/i.test(sql)) {
      const code = p[p.length - 1];
      const room = tables.ov_rooms.find((r) => r.code === code);
      if (room) {
        const setPart = sql.match(/^UPDATE ov_rooms SET\s+(.+?)\s+WHERE\b/i);
        if (setPart) {
          const assigns = setPart[1].split(',');
          let pi = 0;
          for (const a of assigns) {
            const m = a.trim().match(/^([a-z0-9_]+)\s*=\s*(.+)$/i);
            if (!m) continue;
            const col = m[1];
            const rhs = m[2].trim();
            if (rhs === '?') room[col] = p[pi++];
            else if (/^'(.*)'$/.test(rhs)) room[col] = rhs.slice(1, -1);
            else if (/^-?\d+$/.test(rhs)) room[col] = Number(rhs);
          }
        }
      }
      return { success: true, meta: { changes: room ? 1 : 0 } };
    }
    if (/^DELETE FROM ov_rooms WHERE code = \?/i.test(sql)) {
      const before = tables.ov_rooms.length;
      tables.ov_rooms = tables.ov_rooms.filter((r) => r.code !== p[0]);
      return { success: true, meta: { changes: before - tables.ov_rooms.length } };
    }
    if (/^DELETE FROM ov_rooms WHERE status = 'closed' AND updated_at < \?/i.test(sql)) {
      const before = tables.ov_rooms.length;
      tables.ov_rooms = tables.ov_rooms.filter((r) => !(r.status === 'closed' && r.updated_at < p[0]));
      return { success: true, meta: { changes: before - tables.ov_rooms.length } };
    }
    if (/^DELETE FROM ov_rooms WHERE updated_at < \?/i.test(sql)) {
      const before = tables.ov_rooms.length;
      tables.ov_rooms = tables.ov_rooms.filter((r) => r.updated_at >= p[0]);
      return { success: true, meta: { changes: before - tables.ov_rooms.length } };
    }
    // ov_room_players
    if (/^INSERT INTO ov_room_players\b/i.test(sql)) {
      const colMatch = sql.match(/^INSERT INTO ov_room_players\s*\(([^)]+)\)/i);
      const cols = colMatch ? colMatch[1].split(',').map((c) => c.trim()) : [];
      const row = {};
      cols.forEach((c, i) => { row[c] = p[i]; });
      const idx = tables.ov_room_players.findIndex((r) => r.room_code === row.room_code && r.player_id === row.player_id);
      if (idx !== -1) tables.ov_room_players[idx] = { ...tables.ov_room_players[idx], ...row };
      else tables.ov_room_players.push(row);
      return { success: true, meta: { changes: 1 } };
    }
    if (/^UPDATE ov_room_players SET\b/i.test(sql)) {
      const roomCode = p[p.length - 2];
      const playerId = p[p.length - 1];
      const row = tables.ov_room_players.find((r) => r.room_code === roomCode && r.player_id === playerId);
      if (row) {
        const setPart = sql.match(/^UPDATE ov_room_players SET\s+(.+?)\s+WHERE\b/i);
        if (setPart) {
          let pi = 0;
          for (const a of setPart[1].split(',')) {
            const m = a.trim().match(/^([a-z0-9_]+)\s*=\s*\?$/i);
            if (m) row[m[1]] = p[pi++];
          }
        }
      }
      return { success: true, meta: { changes: row ? 1 : 0 } };
    }
    if (/^DELETE FROM ov_room_players\b/i.test(sql)) {
      const before = tables.ov_room_players.length;
      if (/WHERE room_code = \? AND player_id = \?/i.test(sql)) {
        tables.ov_room_players = tables.ov_room_players.filter((r) => !(r.room_code === p[0] && r.player_id === p[1]));
      } else if (/WHERE room_code = \? AND user_id = \?/i.test(sql)) {
        tables.ov_room_players = tables.ov_room_players.filter((r) => !(r.room_code === p[0] && r.user_id === p[1]));
      } else if (/WHERE room_code = \? AND last_seen < \?/i.test(sql)) {
        tables.ov_room_players = tables.ov_room_players.filter((r) => !(r.room_code === p[0] && r.last_seen < p[1]));
      } else if (/WHERE room_code = \?/i.test(sql)) {
        tables.ov_room_players = tables.ov_room_players.filter((r) => r.room_code !== p[0]);
      } else if (/WHERE last_seen < \?/i.test(sql)) {
        tables.ov_room_players = tables.ov_room_players.filter((r) => r.last_seen >= p[0]);
      }
      return { success: true, meta: { changes: before - tables.ov_room_players.length } };
    }
    // ov_room_blocks
    if (/^INSERT INTO ov_room_blocks\b/i.test(sql)) {
      const row = { room_code: p[0], dim: p[1], x: p[2], y: p[3], z: p[4], block_id: p[5], meta: p[6], seq: p[7], updated_by: p[8], updated_at: p[9] };
      const idx = tables.ov_room_blocks.findIndex((r) => r.room_code === row.room_code && r.dim === row.dim && r.x === row.x && r.y === row.y && r.z === row.z);
      if (idx !== -1) tables.ov_room_blocks[idx] = row;
      else tables.ov_room_blocks.push(row);
      return { success: true, meta: { changes: 1 } };
    }
    // ov_room_events
    if (/^INSERT INTO ov_room_events\b/i.test(sql)) {
      const id = nextRoomEventId++;
      tables.ov_room_events.push({
        id, room_code: p[0], seq: p[1], type: p[2], sender_id: p[3],
        sender_name: p[4], target_id: p[5], payload_json: p[6], created_at: p[7]
      });
      return { success: true, meta: { changes: 1, last_row_id: id } };
    }
    if (/^DELETE FROM ov_room_events\b/i.test(sql)) {
      if (/WHERE room_code = \? AND seq < \?/i.test(sql)) {
        tables.ov_room_events = tables.ov_room_events.filter((r) => !(r.room_code === p[0] && r.seq < p[1]));
      }
      return { success: true, meta: { changes: 1 } };
    }
    // ov_room_signals
    if (/^INSERT INTO ov_room_signals\b/i.test(sql)) {
      const id = nextSignalId++;
      tables.ov_room_signals.push({
        id, room_code: p[0], from_peer_id: p[1], to_peer_id: p[2],
        type: p[3], payload_json: p[4], created_at: p[5]
      });
      return { success: true, meta: { changes: 1, last_row_id: id } };
    }
    if (/^DELETE FROM ov_room_signals WHERE room_code = \?/i.test(sql)) {
      const before = tables.ov_room_signals.length;
      tables.ov_room_signals = tables.ov_room_signals.filter((r) => r.room_code !== p[0]);
      return { success: true, meta: { changes: before - tables.ov_room_signals.length } };
    }
    if (/^DELETE FROM ov_room_signals WHERE created_at < \?/i.test(sql)) {
      const before = tables.ov_room_signals.length;
      tables.ov_room_signals = tables.ov_room_signals.filter((r) => r.created_at >= p[0]);
      return { success: true, meta: { changes: before - tables.ov_room_signals.length } };
    }
    // ov_worlds
    if (/^INSERT INTO ov_worlds\b/i.test(sql)) {
      tables.ov_worlds.push({
        id: p[0], user_id: p[1], name: p[2], seed: p[3], mode: p[4], world_type: p[5],
        day_count: p[6], play_time_sec: p[7], blocks_modified: p[8], thumbnail: p[9],
        world_data: p[10], data_bytes: p[11], version: p[12], created_at: p[13], updated_at: p[14]
      });
      return { success: true, meta: { changes: 1 } };
    }
    if (/^UPDATE ov_worlds SET\b/i.test(sql)) {
      const id = p[p.length - 2];
      const userId = p[p.length - 1];
      const w = tables.ov_worlds.find((r) => r.id === id && r.user_id === userId);
      if (w) {
        w.name = p[0]; w.seed = p[1]; w.mode = p[2]; w.world_type = p[3];
        w.day_count = p[4]; w.play_time_sec = p[5]; w.blocks_modified = p[6];
        w.thumbnail = p[7]; w.world_data = p[8]; w.data_bytes = p[9];
        w.version = p[10]; w.updated_at = p[11];
      }
      return { success: true, meta: { changes: w ? 1 : 0 } };
    }
    return { success: true, meta: { changes: 0 } };
  }

  return { prepare, tables };
}

function makeReq(urlPath, { method = 'GET', body, token, cookie, headers = {}, origin = 'https://openvoxel.space.fast' } = {}) {
  const url = urlPath.startsWith('http') ? urlPath : `https://openvoxel.space.fast${urlPath}`;
  const hdrs = { ...headers };
  if (origin !== null) hdrs.Origin = origin;
  if (token) hdrs.Authorization = `Bearer ${token}`;
  if (cookie) hdrs.Cookie = cookie;
  const init = { method, headers: hdrs };
  if (body !== undefined) {
    if (typeof body === 'string') {
      init.body = body;
      if (!hdrs['Content-Type']) hdrs['Content-Type'] = 'application/json';
    } else {
      init.body = JSON.stringify(body);
      hdrs['Content-Type'] = 'application/json';
    }
  }
  return new Request(url, init);
}

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`  [FAIL] ${name}`);
    console.error(`         ${err && err.stack ? err.stack : err}`);
    failed++;
  }
}

function suite(title) {
  console.log(`\n=== ${title} ===`);
}

function assertSecurityHeaders(res, label) {
  assert.equal(res.headers.get('X-Content-Type-Options'), 'nosniff', `${label}: X-Content-Type-Options`);
  assert.equal(res.headers.get('X-Frame-Options'), 'DENY', `${label}: X-Frame-Options`);
  assert.equal(res.headers.get('Referrer-Policy'), 'strict-origin-when-cross-origin', `${label}: Referrer-Policy`);
  assert.ok(res.headers.get('Permissions-Policy'), `${label}: Permissions-Policy`);
  assert.equal(res.headers.get('Cache-Control'), 'no-store', `${label}: Cache-Control`);
}

// =============================================================================
// 1. CORS Allowlist, CSRF Origin/Sec-Fetch-Site, Security Headers & Body Caps
// =============================================================================

suite('1. CORS, CSRF, Security Headers & Body Size Caps (All 9 APIs)');

await test('Rejects untrusted Origin CORS reflection and blocks cross-site POST/DELETE with 403', async () => {
  const db = createUnifiedMockDB();
  const ctx = { env: { DB: db } };

  const endpoints = [
    ['auth', authFn, '/api/auth'],
    ['profile', profileFn, '/api/profile'],
    ['gallery', galleryFn, '/api/gallery'],
    ['leaderboard', leaderboardFn, '/api/leaderboard'],
    ['messages', messagesFn, '/api/messages'],
    ['rooms', roomsFn, '/api/rooms'],
    ['rooms/[code]', roomCodeFn, '/api/rooms/ABCD'],
    ['worlds', worldsFn, '/api/worlds'],
    ['worlds/[id]', worldIdFn, '/api/worlds/w1']
  ];

  for (const [name, mod, pathUrl] of endpoints) {
    // Evil origin on OPTIONS must NOT receive ACAO
    const optRes = await mod.OPTIONS(makeReq(pathUrl, { method: 'OPTIONS', origin: 'https://evil.example' }), ctx);
    assert.equal(optRes.headers.get('Access-Control-Allow-Origin'), null, `${name}: must not reflect evil origin`);
    assertSecurityHeaders(optRes, `${name} OPTIONS`);

    // Allowed origin receives ACAO + Vary: Origin
    const goodOpt = await mod.OPTIONS(makeReq(pathUrl, { method: 'OPTIONS', origin: 'https://openvoxel.space.fast' }), ctx);
    assert.equal(goodOpt.headers.get('Access-Control-Allow-Origin'), 'https://openvoxel.space.fast', `${name}: should allow trusted origin`);
    assert.equal(goodOpt.headers.get('Vary'), 'Origin', `${name}: Vary Origin`);

    // Cross-origin POST rejected with 403 CSRF (or 405 if endpoint disables POST)
    if (mod.POST) {
      const csrfPost = await mod.POST(makeReq(pathUrl, { method: 'POST', origin: 'https://evil.example', body: {} }), { ...ctx, params: { code: 'ABCD', id: 'w1' } });
      assert.ok(csrfPost.status === 403 || csrfPost.status === 405, `${name}: cross-origin POST must return 403/405 (got ${csrfPost.status})`);
      assertSecurityHeaders(csrfPost, `${name} CSRF POST`);
    }

    // Sec-Fetch-Site: cross-site rejected with 403 (or 405 if endpoint disables POST)
    if (mod.POST) {
      const sfsPost = await mod.POST(makeReq(pathUrl, {
        method: 'POST',
        origin: null,
        headers: { 'Sec-Fetch-Site': 'cross-site' },
        body: {}
      }), { ...ctx, params: { code: 'ABCD', id: 'w1' } });
      assert.ok(sfsPost.status === 403 || sfsPost.status === 405, `${name}: Sec-Fetch-Site cross-site POST must return 403/405 (got ${sfsPost.status})`);
    }

    // Cross-origin DELETE rejected with 403 (or 405 if endpoint disables DELETE)
    if (mod.DELETE) {
      const csrfDel = await mod.DELETE(makeReq(pathUrl, { method: 'DELETE', origin: 'https://evil.example' }), { ...ctx, params: { code: 'ABCD', id: 'w1' } });
      assert.ok(csrfDel.status === 403 || csrfDel.status === 405, `${name}: cross-origin DELETE must return 403/405 (got ${csrfDel.status})`);
    }
  }
});

await test('Rejects oversized POST bodies (>MAX_BODY_BYTES) with 413 Payload Too Large', async () => {
  const db = createUnifiedMockDB();
  const ctx = { env: { DB: db } };
  const huge350k = JSON.stringify({ pad: 'A'.repeat(350 * 1024) });
  const rAuth = await authFn.POST(makeReq('/api/auth', { method: 'POST', body: huge350k }), ctx);
  assert.equal(rAuth.status, 413);
  const rRooms = await roomsFn.POST(makeReq('/api/rooms', { method: 'POST', body: huge350k }), ctx);
  assert.equal(rRooms.status, 413);
  const rGallery = await galleryFn.POST(makeReq('/api/gallery', { method: 'POST', body: huge350k }), ctx);
  assert.equal(rGallery.status, 413);
});

// =============================================================================
// 2. Auth Hardening
// =============================================================================

suite('2. Auth Hardening (Rate Limits, Proxy-Aware Secure Cookie, Starter Clamp, Generic 500)');

await test('Sets Secure cookie when X-Forwarded-Proto: https on internal http URL and clamps starter coins/xp', async () => {
  authFn.resetAuthRateLimits();
  const db = createUnifiedMockDB();
  const ctx = { env: { DB: db } };

  const res = await authFn.POST(makeReq('http://internal.worker/api/auth', {
    method: 'POST',
    origin: 'http://internal.worker',
    headers: { 'X-Forwarded-Proto': 'https' },
    body: {
      action: 'register',
      username: 'SecAlice',
      password: 'StrongPassword123!',
      guestData: { coins: 99999999, xp: 99999999 }
    }
  }), ctx);
  assert.equal(res.status, 201);
  const setCookie = res.headers.get('Set-Cookie') || '';
  assert.ok(/;\s*HttpOnly\b/i.test(setCookie), 'Must set HttpOnly');
  assert.ok(/;\s*SameSite=Lax\b/i.test(setCookie), 'Must set SameSite=Lax');
  assert.ok(/;\s*Secure\b/i.test(setCookie), 'Must set Secure when X-Forwarded-Proto is https');

  const data = await res.json();
  assert.ok(data.user.coins <= 2500, `Starter coins clamped (got ${data.user.coins})`);
  assert.ok(data.user.xp <= 5000, `Starter xp clamped (got ${data.user.xp})`);
});

await test('Enforces sliding-window rate limits on failed logins (429) and registrations (429)', async () => {
  authFn.resetAuthRateLimits();
  const db = createUnifiedMockDB();
  const ctx = { env: { DB: db } };

  // 20 failed logins -> 21st returns 429
  for (let i = 0; i < 20; i++) {
    const r = await authFn.POST(makeReq('/api/auth', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '203.0.113.10' },
      body: { action: 'login', username: 'NoSuchUser', password: 'wrongpassword' }
    }), ctx);
    assert.equal(r.status, 401);
  }
  const blockedLogin = await authFn.POST(makeReq('/api/auth', {
    method: 'POST',
    headers: { 'CF-Connecting-IP': '203.0.113.10' },
    body: { action: 'login', username: 'NoSuchUser', password: 'wrongpassword' }
  }), ctx);
  assert.equal(blockedLogin.status, 429);

  // 10 registration attempts from another IP -> 11th returns 429
  for (let i = 0; i < 10; i++) {
    const r = await authFn.POST(makeReq('/api/auth', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '203.0.113.11' },
      body: { action: 'register', username: `RateUsr_${i}`, password: 'StrongPassword123!' }
    }), ctx);
    assert.equal(r.status, 201);
  }
  const blockedReg = await authFn.POST(makeReq('/api/auth', {
    method: 'POST',
    headers: { 'CF-Connecting-IP': '203.0.113.11' },
    body: { action: 'register', username: 'RateUsr_11', password: 'StrongPassword123!' }
  }), ctx);
  assert.equal(blockedReg.status, 429);
  authFn.resetAuthRateLimits();
});

await test('Returns generic 500 errors without leaking internal DB exception messages', async () => {
  const brokenDb = {
    prepare() {
      throw new Error('SECRET_MYSQL_SCHEMA_LEAK_TABLE_XYZ');
    }
  };
  const r = await authFn.GET(makeReq('/api/auth', { token: 'abc' }), { env: { DB: brokenDb } });
  assert.equal(r.status, 500);
  const text = await r.text();
  assert.equal(text.includes('SECRET_MYSQL_SCHEMA_LEAK'), false, 'Must never expose raw error message');
});

// =============================================================================
// 3. Multiplayer Room Token Auth & Anti-Takeover
// =============================================================================

suite('3. Multiplayer Rooms (hostToken/peerToken, Anti-Takeover, Relay Caps)');

await test('Issues opaque hostToken/peerToken, strips tokenHash & hostId from public list, enforces auth on all mutations/polls', async () => {
  const db = createUnifiedMockDB();
  const ctx = { env: { DB: db } };

  // Host creates public room
  const createRes = await roomsFn.POST(makeReq('/api/rooms', {
    method: 'POST',
    body: { hostId: 'host_sec_1', hostName: 'HostOne', isPublic: true, maxPlayers: 4 }
  }), ctx);
  assert.equal(createRes.status, 201);
  const created = await createRes.json();
  assert.ok(typeof created.hostToken === 'string' && created.hostToken.length >= 32, 'hostToken issued');
  assert.equal(JSON.stringify(created).includes('tokenHash'), false, 'tokenHash stripped from response');

  // Public GET /api/rooms must NOT expose hostId or peerId or tokenHash
  const listRes = await roomsFn.GET(makeReq('/api/rooms'), ctx);
  const listed = await listRes.json();
  assert.equal(listed.rooms.length, 1);
  assert.equal(listed.rooms[0].hostId, undefined, 'hostId omitted from public listing');
  assert.equal(JSON.stringify(listed).includes('host_sec_1'), false, 'host peerId omitted from public listing');

  // Guest joins room -> receives peerToken
  const joinRes = await roomCodeFn.POST(makeReq(`/api/rooms/${created.code}`, {
    method: 'POST',
    body: { action: 'join', peerId: 'guest_sec_1', name: 'GuestOne' }
  }), { ...ctx, params: { code: created.code } });
  assert.equal(joinRes.status, 200);
  const joined = await joinRes.json();
  assert.ok(typeof joined.peerToken === 'string' && joined.peerToken.length >= 32, 'peerToken issued');
  assert.equal(JSON.stringify(joined).includes('tokenHash'), false, 'tokenHash stripped from join');

  // Unauthenticated sync & leave return 403
  for (const actionBody of [
    { action: 'sync', playerId: 'guest_sec_1', state: { x: 1, y: 70, z: 1 } },
    { action: 'sync', playerId: 'host_sec_1', state: { x: 1, y: 70, z: 1 } },
    { action: 'leave', playerId: 'guest_sec_1' }
  ]) {
    const unauthAct = await roomCodeFn.POST(makeReq(`/api/rooms/${created.code}`, {
      method: 'POST',
      body: actionBody
    }), { ...ctx, params: { code: created.code } });
    assert.equal(unauthAct.status, 403, `Unauthenticated ${actionBody.action} must return 403`);
  }

  // Wrong-token sync returns 403
  const wrongTokSync = await roomCodeFn.POST(makeReq(`/api/rooms/${created.code}`, {
    method: 'POST',
    headers: { 'X-Room-Token': joined.peerToken },
    body: { action: 'sync', playerId: 'host_sec_1', state: { x: 1, y: 70, z: 1 } }
  }), { ...ctx, params: { code: created.code } });
  assert.equal(wrongTokSync.status, 403, 'Wrong-token sync for another player must return 403');

  // Oversized event (>4 KB) and out-of-bounds block edits are dropped on sync
  const bigEventSync = await roomCodeFn.POST(makeReq(`/api/rooms/${created.code}`, {
    method: 'POST',
    headers: { 'X-Room-Token': joined.peerToken },
    body: {
      action: 'sync',
      playerId: 'guest_sec_1',
      sinceSeq: joined.seq,
      blockEdits: [
        { x: 0, y: -5, z: 0, id: 1 },
        { x: 99999999, y: 64, z: 0, id: 1 }
      ],
      events: [{ type: 'chat', payload: { text: 'X'.repeat(20000) } }]
    }
  }), { ...ctx, params: { code: created.code } });
  assert.equal(bigEventSync.status, 200);
  const bigEventData = await bigEventSync.json();
  assert.equal((bigEventData.blockEdits || []).length, 0, 'Out-of-bounds blocks dropped server-side');
  assert.equal((bigEventData.events || []).length, 0, 'Oversized event dropped server-side');

  // DELETE without hostToken (even with real hostId!) or with guest token fails with 403
  const delNoTok = await roomCodeFn.DELETE(makeReq(`/api/rooms/${created.code}?hostId=host_sec_1`, { method: 'DELETE' }), { ...ctx, params: { code: created.code } });
  assert.equal(delNoTok.status, 403);
  const delGuestTok = await roomCodeFn.DELETE(makeReq(`/api/rooms/${created.code}?hostId=host_sec_1`, {
    method: 'DELETE',
    headers: { 'X-Room-Token': joined.peerToken }
  }), { ...ctx, params: { code: created.code } });
  assert.equal(delGuestTok.status, 403);

  // DELETE with valid hostToken succeeds
  const delOk = await roomCodeFn.DELETE(makeReq(`/api/rooms/${created.code}?hostId=host_sec_1`, {
    method: 'DELETE',
    headers: { 'X-Room-Token': created.hostToken }
  }), { ...ctx, params: { code: created.code } });
  assert.equal(delOk.status, 200);
});

// =============================================================================
// 4. Gallery XSS Validation, Auth Publish & Like Dedup
// =============================================================================

suite('4. Gallery XSS Prevention, Auth-Only Publish & Like Deduplication');

await test('Rejects unauthenticated publish (401), binds author to session, rejects XSS payloads (400), deduplicates likes', async () => {
  const db = createUnifiedMockDB();
  const ctx = { env: { DB: db } };

  // Unauthenticated publish -> 401
  const unauthPub = await galleryFn.POST(makeReq('/api/gallery', {
    method: 'POST',
    body: { action: 'publish', kind: 'blueprint', title: 'Anon', payload: { size: [1, 1, 1], palette: ['stone'], blocks: [[0, 0, 0, 0]] } }
  }), ctx);
  assert.equal(unauthPub.status, 401);

  // Register Alice
  const regA = await (await authFn.POST(makeReq('/api/auth', {
    method: 'POST',
    body: { action: 'register', username: 'GalAlice', password: 'StrongPassword123!' }
  }), ctx)).json();

  // Malicious XSS blueprint size -> 400
  const xssBp = await galleryFn.POST(makeReq('/api/gallery', {
    method: 'POST',
    token: regA.token,
    body: {
      action: 'publish',
      kind: 'blueprint',
      title: 'Evil BP',
      payload: { size: ['<img src=x onerror=alert(1)>', 2, 2], palette: ['stone'], blocks: [[0, 0, 0, 0]] }
    }
  }), ctx);
  assert.equal(xssBp.status, 400);

  // Malicious skin previewColors / SVG data URL -> 400
  const xssSkin = await galleryFn.POST(makeReq('/api/gallery', {
    method: 'POST',
    token: regA.token,
    body: {
      action: 'publish',
      kind: 'skin',
      title: 'Evil Skin',
      payload: { previewColors: ['#fff;background:url(javascript:alert(1))'] }
    }
  }), ctx);
  assert.equal(xssSkin.status, 400);

  const svgSkin = await galleryFn.POST(makeReq('/api/gallery', {
    method: 'POST',
    token: regA.token,
    body: {
      action: 'publish',
      kind: 'skin',
      title: 'SVG Skin',
      payload: { previewColors: ['#112233'], pixelsDataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' }
    }
  }), ctx);
  assert.equal(svgSkin.status, 400);

  // Valid publish ignores forged authorName and binds to GalAlice
  const okPub = await galleryFn.POST(makeReq('/api/gallery', {
    method: 'POST',
    token: regA.token,
    body: {
      action: 'publish',
      kind: 'blueprint',
      title: 'Safe Castle',
      authorName: 'FakeAdmin',
      payload: { size: [2, 2, 2], palette: ['stone'], blocks: [[0, 0, 0, 0]] }
    }
  }), ctx);
  assert.equal(okPub.status, 201);
  const pubData = await okPub.json();
  assert.equal(pubData.item.authorName, 'GalAlice');
  assert.equal(pubData.item.authorId, regA.user.id);

  // Duplicate likes by same user do not inflate count
  const like1 = await (await galleryFn.POST(makeReq('/api/gallery', {
    method: 'POST', token: regA.token, body: { action: 'like', id: pubData.item.id }
  }), ctx)).json();
  assert.equal(like1.likes, 1);

  const like2 = await (await galleryFn.POST(makeReq('/api/gallery', {
    method: 'POST', token: regA.token, body: { action: 'like', id: pubData.item.id }
  }), ctx)).json();
  assert.equal(like2.likes, 1);
  assert.equal(like2.alreadyLiked, true);
});

// =============================================================================
// 5. Leaderboard & Profile Anti-Tampering + Privacy
// =============================================================================

suite('5. Leaderboard & Profile Hardening');

await test('Leaderboard enforces first-post delta bounds and prevents guest overwrite', async () => {
  const db = createUnifiedMockDB();
  const ctx = { env: { DB: db } };

  const reg = await (await authFn.POST(makeReq('/api/auth', {
    method: 'POST',
    body: { action: 'register', username: 'LbUser', password: 'StrongPassword123!' }
  }), ctx)).json();

  // First post with absurd numbers is bounded from 0!
  const firstPost = await (await leaderboardFn.POST(makeReq('/api/leaderboard', {
    method: 'POST',
    token: reg.token,
    body: { blocksMined: 999999999, coins: 999999999, xp: 999999999, advancements: 999 }
  }), ctx)).json();
  assert.equal(firstPost.entry.stats.blocksMined, 50000);
  assert.equal(firstPost.entry.stats.coins, 50000);
  assert.equal(firstPost.entry.xp, 50000);
  assert.equal(firstPost.entry.stats.advancements, 100);

  // Guest creates a row, second unauthenticated caller cannot overwrite it (403)
  const g1 = await leaderboardFn.POST(makeReq('/api/leaderboard', {
    method: 'POST',
    body: { guestId: 'guest_unique_1', username: 'GuestOne', blocksMined: 100 }
  }), ctx);
  assert.equal(g1.status, 200);

  const g2 = await leaderboardFn.POST(makeReq('/api/leaderboard', {
    method: 'POST',
    body: { guestId: 'guest_unique_1', username: 'Hijacked', blocksMined: 500 }
  }), ctx);
  assert.equal(g2.status, 403);
});

await test('Profile clamps balance/stat jumps, rejects SVG avatar, strips unauth currentRoom, enforces block on add_friend & rate limits lookups', async () => {
  profileFn.resetProfileRateLimits();
  const db = createUnifiedMockDB();
  const ctx = { env: { DB: db } };

  const a = await (await authFn.POST(makeReq('/api/auth', {
    method: 'POST',
    body: { action: 'register', username: 'ProfAlice', password: 'StrongPassword123!' }
  }), ctx)).json();
  const b = await (await authFn.POST(makeReq('/api/auth', {
    method: 'POST',
    body: { action: 'register', username: 'ProfBob', password: 'StrongPassword123!' }
  }), ctx)).json();

  // Profile sync clamps coins/xp/stats and ignores SVG avatarSkin
  const syncRes = await (await profileFn.POST(makeReq('/api/profile', {
    method: 'POST',
    token: a.token,
    body: {
      coins: 99999999,
      xp: 99999999,
      currentRoom: 'ROOM99',
      avatarSkin: 'data:image/svg+xml;base64,PHN2Zz4=',
      stats: { blocksMined: 99999999, advancements: 999 }
    }
  }), ctx)).json();
  assert.ok(syncRes.user.coins <= 5500, `Profile coins bounded (got ${syncRes.user.coins})`);
  assert.ok(syncRes.user.xp <= 5000, `Profile xp bounded (got ${syncRes.user.xp})`);
  assert.equal(syncRes.user.avatarSkin, 'steve', 'SVG avatar rejected');
  assert.equal(syncRes.user.stats.blocksMined, 50000);
  assert.equal(syncRes.user.stats.advancements, 100);

  // Unauthenticated GET /api/profile?code= strips id, currentRoom, lastSeenAt
  const unauthLookup = await (await profileFn.GET(makeReq(`/api/profile?code=${a.user.friendCode}`), ctx)).json();
  assert.equal(unauthLookup.player.id, undefined, 'id stripped for unauth lookup');
  assert.equal(unauthLookup.player.currentRoom, undefined, 'currentRoom stripped for unauth lookup');
  assert.equal(unauthLookup.player.lastSeenAt, undefined, 'lastSeenAt stripped for unauth lookup');

  // Alice blocks Bob -> Bob cannot add Alice as friend (403)
  await messagesFn.POST(makeReq('/api/messages', {
    method: 'POST',
    token: a.token,
    body: { action: 'block', username: 'ProfBob' }
  }), ctx);
  const addBlocked = await profileFn.POST(makeReq('/api/profile', {
    method: 'POST',
    token: b.token,
    body: { action: 'add_friend', friendCode: a.user.friendCode }
  }), ctx);
  assert.equal(addBlocked.status, 403);

  // Friend-code lookup rate limit triggers 429 after 30 lookups/min
  profileFn.resetProfileRateLimits();
  for (let i = 0; i < 30; i++) {
    const r = await profileFn.GET(makeReq(`/api/profile?code=${a.user.friendCode}`, {
      headers: { 'CF-Connecting-IP': '198.51.100.7' }
    }), ctx);
    assert.equal(r.status, 200);
  }
  const rlLookup = await profileFn.GET(makeReq(`/api/profile?code=${a.user.friendCode}`, {
    headers: { 'CF-Connecting-IP': '198.51.100.7' }
  }), ctx);
  assert.equal(rlLookup.status, 429);
  profileFn.resetProfileRateLimits();
});

// =============================================================================
// 6. Messaging Read-Only GET, Block Severs Friendship & Homoglyphs
// =============================================================================

suite('6. Messaging Hardening (Read-Only GET, Block Severs Friends, No blockedMe Leak, Homoglyphs)');

await test('GET ?with= is strictly read-only, omits blockedMe, block severs friendship & hides from search, homoglyphs caught', async () => {
  const db = createUnifiedMockDB();
  const ctx = { env: { DB: db } };

  const a = await (await authFn.POST(makeReq('/api/auth', {
    method: 'POST',
    body: { action: 'register', username: 'MsgAlice', password: 'StrongPassword123!' }
  }), ctx)).json();
  const b = await (await authFn.POST(makeReq('/api/auth', {
    method: 'POST',
    body: { action: 'register', username: 'MsgBob', password: 'StrongPassword123!' }
  }), ctx)).json();

  // Become friends first
  await profileFn.POST(makeReq('/api/profile', {
    method: 'POST', token: a.token, body: { action: 'add_friend', friendCode: b.user.friendCode }
  }), ctx);
  assert.equal(db.tables.ov_friends.length, 2);

  // Alice sends DM to Bob
  await messagesFn.POST(makeReq('/api/messages', {
    method: 'POST', token: a.token, body: { to: 'MsgBob', body: 'Hello Bob!' }
  }), ctx);

  // Bob GETs thread -> read_at stays 0 (read-only GET!)
  const t1 = await (await messagesFn.GET(makeReq('/api/messages?with=MsgAlice', { token: b.token }), ctx)).json();
  assert.equal(t1.messages.length, 1);
  assert.equal(t1.blockedMe, undefined, 'blockedMe must not be exposed');
  assert.equal(db.tables.ov_direct_messages[0].read_at, 0, 'GET must not mutate read_at');

  // Explicit POST action: mark_read updates read_at
  const mr = await (await messagesFn.POST(makeReq('/api/messages', {
    method: 'POST', token: b.token, body: { action: 'mark_read', with: 'MsgAlice' }
  }), ctx)).json();
  assert.equal(mr.ok, true);
  assert.ok(db.tables.ov_direct_messages[0].read_at > 0, 'POST mark_read sets read_at');

  // Bob blocks Alice -> severs mutual ov_friends rows AND hides Bob from Alice's search
  await messagesFn.POST(makeReq('/api/messages', {
    method: 'POST', token: b.token, body: { action: 'block', username: 'MsgAlice' }
  }), ctx);
  assert.equal(db.tables.ov_friends.length, 0, 'Blocking must delete mutual friendships');

  const aliceSearch = await (await messagesFn.GET(makeReq('/api/messages?search=MsgBob', { token: a.token }), ctx)).json();
  assert.equal(aliceSearch.players.length, 0, 'Blocker hidden from blocked user search');

  // Cyrillic homoglyph profanity (f u с k with Cyrillic 'с' \u0441) is caught
  const homoServer = messagesFn.filterMessage('What the fu\u0441k is this');
  assert.equal(homoServer.filtered, true, 'Server catches Cyrillic homoglyph profanity');
  assert.ok(homoServer.text.includes('****'), 'Server masks Cyrillic homoglyph profanity');
});

// =============================================================================
// 7. Cloud Worlds Security (Server + Client RLE Bomb & Prototype Pollution)
// =============================================================================

suite('7. Cloud Worlds Security (Generic 403, Future Timestamp Clamp, RLE Bomb, Prototype Pollution)');

await test('Server returns generic 403 on cross-account ID collision and clamps future updatedAt', async () => {
  const db = createUnifiedMockDB();
  const ctx = { env: { DB: db } };

  const a = await (await authFn.POST(makeReq('/api/auth', {
    method: 'POST', body: { action: 'register', username: 'WorldA', password: 'StrongPassword123!' }
  }), ctx)).json();
  const b = await (await authFn.POST(makeReq('/api/auth', {
    method: 'POST', body: { action: 'register', username: 'WorldB', password: 'StrongPassword123!' }
  }), ctx)).json();

  const farFuture = Date.now() + 365 * 24 * 3600 * 1000;
  const createA = await (await worldsFn.POST(makeReq('/api/worlds', {
    method: 'POST',
    token: a.token,
    body: { id: 'shared_id_1', name: 'A World', seed: '42', worldData: '{"v":1}', updatedAt: farFuture }
  }), ctx)).json();
  assert.equal(createA.ok, true);
  assert.ok(createA.world.updatedAt <= Date.now() + 5000, 'Future updatedAt must be clamped to <= now');

  const collideB = await worldsFn.POST(makeReq('/api/worlds', {
    method: 'POST',
    token: b.token,
    body: { id: 'shared_id_1', name: 'B World', seed: '99', worldData: '{"v":1}' }
  }), ctx);
  assert.equal(collideB.status, 403);
  const collideData = await collideB.json();
  assert.equal(/another account/i.test(collideData.error), false, 'Must not confirm cross-account ID existence');
});

await test('Client cloud_worlds.js throws RangeError on RLE bombs and prevents prototype pollution', async () => {
  const sandbox = {
    window: {},
    globalThis: null,
    console,
    Date,
    Math,
    JSON,
    Object,
    Array,
    Number,
    String,
    Boolean,
    RegExp,
    Error,
    RangeError,
    Promise,
    Uint8Array,
    Int32Array,
    ArrayBuffer
  };
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;
  sandbox.MC = {};
  vm.runInNewContext(fs.readFileSync(path.join(SRC, 'cloud_worlds.js'), 'utf8'), sandbox, { filename: 'cloud_worlds.js' });

  // RLE sparse bomb -> RangeError
  const sparseBomb = JSON.stringify({
    __ovCloudWorld: 1,
    worldState: { chunks: { '0,0': { __rleSparse: 1, d: [0, -50000000, 1] } } }
  });
  assert.throws(() => sandbox.MC.CloudWorlds.decodeWorldPayload(sparseBomb), RangeError);

  // RLE dense bomb -> RangeError
  const denseBomb = JSON.stringify({
    __ovCloudWorld: 1,
    worldState: { chunks: { '0,0': { __rleDense: 1, d: [-50000000, 1] } } }
  });
  assert.throws(() => sandbox.MC.CloudWorlds.decodeWorldPayload(denseBomb), RangeError);

  // Prototype pollution payload
  const protoPayload = '{"__ovCloudWorld":1,"worldState":{"chunks":{"__proto__":{"polluted":true},"0,0":[1,1]},"dimensions":{"constructor":{"prototype":{"polluted2":true}}}}}';
  const decoded = sandbox.MC.CloudWorlds.decodeWorldPayload(protoPayload);
  assert.equal(({}).polluted, undefined, 'Object.prototype must not be polluted');
  assert.equal(({}).polluted2, undefined, 'Object.prototype must not be polluted via constructor');
  assert.equal(Object.prototype.hasOwnProperty.call(decoded.worldState.chunks, '__proto__'), false);
});

// =============================================================================
// 8. Client Multiplayer Hardening
// =============================================================================

suite('8. Client Multiplayer Hardening (host_migrate, welcome, block, chat/dm blocklist, cosmetics, chunks)');

await test('Blocks spoofed host_migrate/welcome, invalid block coords, blocked-user chat/DM, SVG skins & chunk DoS', async () => {
  const sandbox = {
    window: {},
    globalThis: null,
    console,
    Date,
    Math,
    JSON,
    Object,
    Array,
    Number,
    String,
    Boolean,
    RegExp,
    Error,
    Map,
    Set,
    Promise,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval
  };
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;
  sandbox.MC = {};
  vm.runInNewContext(fs.readFileSync(path.join(SRC, 'messaging.js'), 'utf8'), sandbox, { filename: 'messaging.js' });
  vm.runInNewContext(fs.readFileSync(path.join(SRC, 'multiplayer.js'), 'utf8'), sandbox, { filename: 'multiplayer.js' });

  // Drive MC.Multiplayer V2 through its real 1-RTT server sync transport
  let syncCalls = 0;
  sandbox.fetch = async (url, init) => {
    const body = JSON.parse((init && init.body) || '{}');
    if (body.action === 'join') {
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        text: async () => JSON.stringify({
          ok: true,
          code: 'SECR1',
          playerId: body.playerId,
          roomToken: 'tok_guest_sec_1234567890abcdef',
          isHost: false,
          isOwner: false,
          seq: 1,
          room: {
            code: 'SECR1',
            hostId: 'real_host',
            hostName: 'RealHost',
            seedInt: 123,
            worldMode: 'default',
            gameMode: 'survival',
            status: 'open'
          },
          players: [
            { playerId: 'real_host', name: 'RealHost', role: 'host', skin: 'steve', x: 0, y: 72, z: 0 },
            { playerId: 'peer_cos', name: 'CosPlayer', role: 'guest', skin: 'steve', x: 1, y: 72, z: 1 }
          ],
          blocks: [],
          events: []
        })
      };
    }
    if (body.action === 'sync') {
      syncCalls++;
      if (syncCalls === 1) {
        return {
          ok: true,
          status: 200,
          headers: { get: () => null },
          text: async () => JSON.stringify({
            ok: true,
            seq: 10,
            isHost: false,
            isOwner: false,
            room: { code: 'SECR1', hostId: 'real_host', hostName: 'RealHost', status: 'open', seq: 10 },
            players: [
              { playerId: 'real_host', name: 'RealHost', role: 'host', skin: 'steve', x: 0, y: 72, z: 0 },
              {
                playerId: 'peer_cos',
                name: 'CosPlayer',
                role: 'guest',
                skin: 'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+',
                cosmetics: JSON.parse('{"cape":"fire","__proto__":{"pollutedMp":true}}'),
                x: 2, y: 72, z: 2
              }
            ],
            blockEdits: [
              { x: 0, y: -5, z: 0, id: 1, seq: 2, updatedBy: 'real_host' },
              { x: 0, y: 200, z: 0, id: 1, seq: 3, updatedBy: 'real_host' },
              { x: 99999999, y: 64, z: 0, id: 1, seq: 4, updatedBy: 'real_host' },
              { x: 10, y: 64, z: 10, id: 1, seq: 5, updatedBy: 'real_host' }
            ],
            events: [
              { seq: 6, type: 'chat', senderId: 'troll_peer', senderName: 'TrollUser', payload: { text: 'hello' } },
              { seq: 7, type: 'dm', senderId: 'troll_peer', senderName: 'TrollUser', targetId: body.playerId, payload: { text: 'hello dm' } }
            ]
          })
        };
      }
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        text: async () => JSON.stringify({ ok: true, seq: 10, players: [], blockEdits: [], events: [] })
      };
    }
    return { ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify({ ok: true }) };
  };

  const mp = sandbox.MC.Multiplayer.createSession();

  let welcomeCount = 0;
  let blockEdits = 0;
  let chatCount = 0;
  let dmCount = 0;
  let lastCos = null;
  mp.onWelcome(() => { welcomeCount++; });
  mp.onBlockEdit(() => { blockEdits++; });
  mp.onChat(() => { chatCount++; });
  mp.onDirectMessage(() => { dmCount++; });
  mp.onCosmetics((e) => { lastCos = e; });

  await sandbox.MC.Messaging.blockUser('TrollUser');

  const joinRes = await mp.joinOnlineRoom('SECR1', { playerName: 'SecGuest' });
  assert.equal(joinRes.ok, true);
  await new Promise((r) => setTimeout(r, 260));
  const statusBeforeDisconnect = mp.getStatus();
  mp.disconnect();

  assert.equal(statusBeforeDisconnect.hostId, 'real_host', 'Server-authoritative hostId preserved');
  assert.equal(welcomeCount, 1, 'Authoritative welcome emitted exactly once');
  assert.equal(blockEdits, 1, 'Out-of-bounds block edits rejected; valid edit accepted');
  assert.equal(chatCount, 0, 'Blocked user chat dropped');
  assert.equal(dmCount, 0, 'Blocked user DM dropped');
  assert.ok(lastCos, 'Cosmetics update processed');
  assert.equal(lastCos.skin, 'steve', 'SVG data URI skin rejected');
  assert.equal(({}).pollutedMp, undefined, 'Prototype not polluted via cosmetics');

  // 7. Client ChatFilter catches Cyrillic homoglyph profanity
  const homoClient = sandbox.MC.ChatFilter.filter('What the fu\u0441k');
  assert.equal(homoClient.filtered, true, 'Client filter catches Cyrillic homoglyph profanity');
});

// =============================================================================
// 9. Client Storage, SkinStudio, UI Thumbnail, Debug API Gate, CSP & Shell
// =============================================================================

suite('9. Client Token Storage, Offline Password Hashing, SVG Blocks, Debug Gate & CSP');

await test('MC.Platform keeps session token out of localStorage and hashes offline fallback passwords', async () => {
  const storeMap = new Map([['openvoxel_platform_v4_token', 'legacy_leaked_token']]);
  const mockLS = {
    getItem: (k) => (storeMap.has(k) ? storeMap.get(k) : null),
    setItem: (k, v) => { storeMap.set(k, String(v)); },
    removeItem: (k) => { storeMap.delete(k); }
  };
  const sandbox = {
    window: {},
    globalThis: null,
    localStorage: mockLS,
    fetch: () => Promise.reject(new Error('offline')),
    crypto: globalThis.crypto,
    TextEncoder,
    Uint8Array,
    console, Date, Math, JSON, Object, Array, Number, String, Boolean, RegExp, Error, Promise
  };
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;
  sandbox.MC = {};
  vm.runInNewContext(fs.readFileSync(path.join(SRC, 'online_platform.js'), 'utf8'), sandbox, { filename: 'online_platform.js' });

  sandbox.MC.Platform.init();
  assert.equal(storeMap.has('openvoxel_platform_v4_token'), false, 'Legacy localStorage token must be purged on init');

  const reg = await sandbox.MC.Platform.register('OfflineHero', 'MySecretPass99!');
  assert.equal(reg.ok, true);
  assert.equal(storeMap.has('openvoxel_platform_v4_token'), false, 'Token never written to localStorage');

  const storedUsersJson = storeMap.get('openvoxel_platform_v4_offline_users') || '';
  assert.equal(storedUsersJson.includes('MySecretPass99!'), false, 'Offline password must NOT be stored in plaintext');
  assert.ok(storedUsersJson.includes('passwordHash'), 'Offline password must be stored hashed');

  const badLogin = await sandbox.MC.Platform.login('OfflineHero', 'WrongPass!');
  assert.equal(badLogin.ok, false);
  const okLogin = await sandbox.MC.Platform.login('OfflineHero', 'MySecretPass99!');
  assert.equal(okLogin.ok, true);
});

await test('MC.SkinStudio.importPNGDataUrl rejects SVG data URIs', async () => {
  const sandbox = {
    window: {},
    globalThis: null,
    console, Date, Math, JSON, Object, Array, Number, String, Boolean, RegExp, Error, Promise,
    Uint8Array, Uint8ClampedArray, Int32Array
  };
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;
  sandbox.MC = {};
  vm.runInNewContext(fs.readFileSync(path.join(SRC, 'skin_studio.js'), 'utf8'), sandbox, { filename: 'skin_studio.js' });

  await assert.rejects(
    () => sandbox.MC.SkinStudio.importPNGDataUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='),
    /Invalid skin image data URL/
  );
});

await test('src/ui.js rejects SVG thumbnails, src/main.js gates debug API to localhost, src/shell.html preserves #hud-top-left, build.mjs injects CSP', async () => {
  const uiSrc = fs.readFileSync(path.join(SRC, 'ui.js'), 'utf8');
  assert.ok(/\^data:image\\\/\(:?\?:png\|jpeg\|jpg\|webp\);base64,/.test(uiSrc) || uiSrc.includes('/^data:image\\/(?:png|jpeg|jpg|webp);base64,'), 'ui.js must strictly allowlist raster thumbnail data URIs');

  const mainSrc = fs.readFileSync(path.join(SRC, 'main.js'), 'utf8');
  assert.ok(mainSrc.includes('function isLocalDebugHost()'), 'main.js must define isLocalDebugHost()');
  // Execute isLocalDebugHost logic directly for prod vs localhost
  const fnMatch = mainSrc.match(/function isLocalDebugHost\(\)\s*\{[\s\S]*?\n  \}/);
  assert.ok(fnMatch, 'Extract isLocalDebugHost');
  const checkHost = (protocol, hostname) => {
    const sb = { window: { location: { protocol, hostname } }, String };
    vm.runInNewContext(fnMatch[0] + '; result = isLocalDebugHost();', sb);
    return sb.result;
  };
  assert.equal(checkHost('http:', '127.0.0.1'), true, '127.0.0.1 allows debug API (smoke test)');
  assert.equal(checkHost('http:', 'localhost'), true, 'localhost allows debug API');
  assert.equal(checkHost('file:', ''), true, 'file: allows debug API');
  assert.equal(checkHost('https:', 'openvoxel.space.fast'), false, 'Production host hides debug API');

  const shellHtml = fs.readFileSync(path.join(SRC, 'shell.html'), 'utf8');
  assert.ok(shellHtml.includes('<meta name="referrer" content="strict-origin-when-cross-origin">'), 'shell.html sets Referrer-Policy meta');
  assert.ok(shellHtml.includes('<div id="hud-top-left">'), 'shell.html preserves #hud-top-left');

  const buildSrc = fs.readFileSync(path.join(ROOT, 'build.mjs'), 'utf8');
  assert.ok(buildSrc.includes('Content-Security-Policy') && buildSrc.includes("script-src \\'self\\'"), 'build.mjs injects strict CSP meta for multi-file build');
});

console.log(`\n========================================`);
console.log(`OpenVoxel Security Regression Suite: ${passed}/${passed + failed} passed, ${failed} failed`);
console.log(`========================================`);
if (failed > 0) process.exit(1);
