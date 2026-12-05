// In-memory SQLite-backed Spacefast/D1 DB adapter for tests & local E2E server.
// Translates the small subset of MySQL DDL/upsert syntax used by functions/api/*.js
// into SQLite so REAL SQL queries execute faithfully against node:sqlite.

import { DatabaseSync } from 'node:sqlite';

const CONFLICT_TARGETS = {
  ov_room_players: '(room_code, player_id)',
  ov_room_blocks: '(room_code, dim, x, y, z)',
  ov_room_block_entities: '(room_code, dim, x, y, z)',
  ov_rooms: '(code)',
  ov_users: '(id)',
  ov_sessions: '(token)',
  ov_realms: '(id)',
  ov_realm_members: '(realm_id, user_id)',
  ov_worlds: '(id)',
  ov_friends: '(user_id, friend_id)',
  ov_friendships: '(user_id, friend_id)',
  ov_blocked_users: '(user_id, blocked_user_id)',
  ov_presence: '(user_id)'
};

export function translateMysqlToSqlite(rawSql) {
  let sql = String(rawSql || '').trim();
  // Normalize whitespace for regex matching while keeping string literals intact
  if (/^CREATE\s+TABLE/i.test(sql)) {
    const hasAutoIncId = /\bid\s+(?:BIGINT|INTEGER|INT)\s+(?:NOT\s+NULL\s+)?AUTO_INCREMENT/i.test(sql);
    sql = sql
      .replace(/(?:BIGINT|INTEGER|INT)\s+(?:NOT\s+NULL\s+)?AUTO_INCREMENT\s+PRIMARY\s+KEY/gi, 'INTEGER PRIMARY KEY AUTOINCREMENT')
      .replace(/(?:BIGINT|INTEGER|INT)\s+(?:NOT\s+NULL\s+)?PRIMARY\s+KEY\s+AUTO_INCREMENT/gi, 'INTEGER PRIMARY KEY AUTOINCREMENT')
      .replace(/\bid\s+(?:BIGINT|INTEGER|INT)\s+(?:NOT\s+NULL\s+)?AUTO_INCREMENT/gi, 'id INTEGER PRIMARY KEY AUTOINCREMENT')
      .replace(/\bAUTO_INCREMENT\b/gi, 'AUTOINCREMENT')
      // Strip MySQL inline INDEX / KEY declarations inside CREATE TABLE
      .replace(/,\s*(?:UNIQUE\s+)?(?:INDEX|KEY)\s+[a-zA-Z0-9_`]+\s*\([^)]*\)/gi, '')
      .replace(/\bENGINE\s*=\s*\w+/gi, '')
      .replace(/\bDEFAULT\s+CHARSET\s*=\s*\w+/gi, '');
    if (hasAutoIncId) {
      sql = sql.replace(/,\s*PRIMARY\s+KEY\s*\(\s*id\s*\)/gi, '');
    }
    return sql;
  }

  if (/^INSERT\s+IGNORE\s+INTO\b/i.test(sql)) {
    sql = sql.replace(/^INSERT\s+IGNORE\s+INTO\b/i, 'INSERT OR IGNORE INTO');
  }

  // Translate MySQL GREATEST/LEAST scalar functions to SQLite multi-arg MAX/MIN
  sql = sql.replace(/\bGREATEST\s*\(/gi, 'MAX(').replace(/\bLEAST\s*\(/gi, 'MIN(');

  // Translate MySQL ON DUPLICATE KEY UPDATE to SQLite ON CONFLICT(...) DO UPDATE SET ...
  const dupMatch = sql.match(/\bON\s+DUPLICATE\s+KEY\s+UPDATE\b/i);
  if (dupMatch) {
    const tblMatch = sql.match(/^INSERT\s+(?:OR\s+\w+\s+)?INTO\s+`?([a-zA-Z0-9_]+)`?/i);
    const tbl = tblMatch ? tblMatch[1].toLowerCase() : '';
    const target = CONFLICT_TARGETS[tbl] || '';
    const idx = dupMatch.index;
    const head = sql.slice(0, idx);
    let tail = sql.slice(idx + dupMatch[0].length);
    tail = tail.replace(/\bVALUES\s*\(\s*`?([a-zA-Z0-9_]+)`?\s*\)/gi, 'excluded.$1');
    sql = `${head}ON CONFLICT${target} DO UPDATE SET${tail}`;
  }

  return sql;
}

function normalizeArg(v) {
  if (v === undefined) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  return v;
}

export function createSqliteD1() {
  const sqlite = new DatabaseSync(':memory:');
  return {
    _sqlite: sqlite,
    close() {
      try { sqlite.close(); } catch (_) {}
    },
    prepare(rawSql) {
      const translated = translateMysqlToSqlite(rawSql);
      return {
        _args: [],
        bind(...args) {
          this._args = args.map(normalizeArg);
          return this;
        },
        async run() {
          const stmt = sqlite.prepare(translated);
          const info = stmt.run(...this._args);
          return {
            success: true,
            meta: {
              changes: Number(info.changes || 0),
              last_row_id: Number(info.lastInsertRowid || 0)
            }
          };
        },
        async first() {
          const stmt = sqlite.prepare(translated);
          const row = stmt.get(...this._args);
          return row === undefined ? null : { ...row };
        },
        async all() {
          const stmt = sqlite.prepare(translated);
          const rows = stmt.all(...this._args);
          return { results: rows.map((r) => ({ ...r })) };
        }
      };
    }
  };
}
