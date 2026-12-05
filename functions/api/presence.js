// Spacefast Function: /api/presence
// Live player presence, friend activity status, one-click world invites,
// unread DM delta feed, and optional burst Server-Sent Events (SSE) stream
// backed by env.DB (MySQL).

const SESSION_COOKIE_NAME = 'ov_session';
const PRESENCE_ONLINE_WINDOW_MS = 90 * 1000; // 90 seconds
const INVITE_TTL_MS = 15 * 60 * 1000; // 15 minutes
const INVITE_RATE_WINDOW_MS = 60 * 1000; // 1 minute
const INVITE_RATE_MAX_IN_WINDOW = 10; // max 10 invites/min
const MAX_RATE_BUCKETS = 2000;
const MAX_BODY_BYTES = 32768; // 32 KB

const DEFAULT_SSE_POLL_INTERVAL_MS = 2500; // 2.5s internal DB poll
const DEFAULT_SSE_MAX_DURATION_MS = 20000; // 20s burst window (< 60s Worker limit)

let ssePollIntervalMs = DEFAULT_SSE_POLL_INTERVAL_MS;
let sseMaxDurationMs = DEFAULT_SSE_MAX_DURATION_MS;

const VALID_STATUSES = new Set(['online', 'in_world', 'in_realm', 'away', 'offline']);
const VALID_JOIN_TYPES = new Set(['room', 'realm', 'visit']);
const VALID_VISIBILITIES = new Set(['friends', 'public', 'invisible']);
const VALID_INVITE_DECISIONS = new Set(['accepted', 'declined']);

const MAX_ACTIVITY_LEN = 120;
const MAX_WORLD_MODE_LEN = 32;
const MAX_JOIN_TARGET_LEN = 64;
const MAX_WORLD_NAME_LEN = 80;
const MAX_INVITE_MESSAGE_LEN = 160;
const MAX_DAY_NUM = 1000000;

const JOIN_TARGET_RE = /^[A-Za-z0-9_-]{1,64}$/;

const PRODUCTION_ALLOWED_ORIGINS = new Set([
  'https://openvoxel.space.fast'
]);

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), geolocation=(), payment=(), microphone=(self)',
  'Cache-Control': 'no-store'
};

const initializedDbs = new WeakSet();
const inviteRateBuckets = new Map();

// ---------------------------------------------------------------------------
// Test/Config Helpers
// ---------------------------------------------------------------------------

export function resetPresenceRateLimits() {
  inviteRateBuckets.clear();
}

export function configureSseTimingForTests(opts = {}) {
  if (opts && typeof opts.pollIntervalMs === 'number' && opts.pollIntervalMs >= 5) {
    ssePollIntervalMs = Math.min(opts.pollIntervalMs, 10000);
  } else {
    ssePollIntervalMs = DEFAULT_SSE_POLL_INTERVAL_MS;
  }
  if (opts && typeof opts.maxDurationMs === 'number' && opts.maxDurationMs >= 10) {
    sseMaxDurationMs = Math.min(opts.maxDurationMs, 30000);
  } else {
    sseMaxDurationMs = DEFAULT_SSE_MAX_DURATION_MS;
  }
}

// ---------------------------------------------------------------------------
// Self-Contained Server-Side Moderation Filter (mirrors functions/api/messages.js)
// ---------------------------------------------------------------------------

const ZERO_WIDTH_RE = /[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g;

const HOMOGLYPH_MAP = {
  '\u0430': 'a', '\u0410': 'a',
  '\u0435': 'e', '\u0415': 'e',
  '\u0456': 'i', '\u0406': 'i',
  '\u043E': 'o', '\u041E': 'o',
  '\u0440': 'p', '\u0420': 'p',
  '\u0441': 'c', '\u0421': 'c',
  '\u0443': 'y', '\u0423': 'y',
  '\u0445': 'x', '\u0425': 'x',
  '\u043A': 'k', '\u041A': 'k',
  '\u043C': 'm', '\u041C': 'm',
  '\u043D': 'h', '\u041D': 'h',
  '\u0442': 't', '\u0422': 't',
  '\u0455': 's', '\u0405': 's',
  '\u0458': 'j', '\u0408': 'j',
  '\u03B1': 'a', '\u0391': 'a',
  '\u03B5': 'e', '\u0395': 'e',
  '\u03B9': 'i', '\u0399': 'i',
  '\u03BF': 'o', '\u039F': 'o',
  '\u03C1': 'p', '\u03A1': 'p',
  '\u03BA': 'k', '\u039A': 'k',
  '\u03BD': 'v', '\u039D': 'n',
  '\u03C4': 't', '\u03A4': 't',
  '\u03C5': 'u', '\u03A5': 'y',
  '\u03C7': 'x', '\u03A7': 'x'
};

const LEET_MAP = {
  '0': 'o',
  '1': 'i',
  '!': 'i',
  '|': 'i',
  '3': 'e',
  '4': 'a',
  '@': 'a',
  '5': 's',
  '$': 's',
  '7': 't',
  '+': 't',
  '8': 'b',
  '9': 'g',
  '(': 'c',
  '<': 'c'
};

const SAFE_WORDS = new Set([
  'grass', 'grassy', 'glass', 'glassy', 'glasses', 'classic', 'classical', 'class', 'classes',
  'pass', 'passed', 'passes', 'passing', 'compass', 'bypass', 'mass', 'massive', 'brass', 'bass',
  'basement', 'assemble', 'asset', 'assign', 'assist', 'assume', 'assure', 'obsidian', 'scrap',
  'scraps', 'scrape', 'skyscraper', 'title', 'titles', 'night', 'nights', 'nightmare', 'knight',
  'knights', 'midnight', 'tonight', 'pickaxe', 'pickaxes', 'spruce', 'slime', 'slimes', 'blaze',
  'blazes', 'blazing', 'hellstone', 'bedrock', 'hello', 'shell', 'shells', 'button', 'buttons',
  'butter', 'butterfly', 'hoe', 'hoes', 'spice', 'spicy', 'raccoon', 'cocoon', 'tycoon', 'lagoon',
  'bigger', 'digger', 'trigger', 'nugget', 'nuggets', 'shuttle', 'shirt', 'shift', 'predict',
  'grape', 'grapes', 'document', 'cucumber', 'analyze', 'canal', 'final', 'signal', 'arsenal',
  'skywars', 'monkeys', 'donkeys', 'keys', 'flag', 'flags', 'bag', 'tag', 'lag', 'drag', 'pitch',
  'witch', 'rich', 'switch', 'twitch', 'glitch', 'piston', 'bastion', 'master', 'faster',
  'blaster', 'dam', 'damage', 'damp'
]);

const SEVERE_STEMS = [
  'nigger', 'nigga', 'niggaz', 'niggers', 'niggas', 'n1gger', 'n1gga',
  'faggot', 'faggots', 'fagget', 'faggit',
  'kike', 'kikes',
  'wetback', 'wetbacks',
  'beaner', 'beaners',
  'gook', 'gooks',
  'chink', 'chinks',
  'raghead', 'towelhead', 'sandnigger',
  'tranny', 'trannies',
  'retard', 'retards', 'retarded',
  'spastic',
  'nazism', 'neonazi'
];

const SEVERE_EXACT = new Set([
  'fag', 'fags', 'faggy',
  'spic', 'spics', 'spick', 'spicks',
  'coon', 'coons',
  'dyke', 'dykes',
  'kys', 'nazi', 'nazis'
]);

const SEVERE_PHRASES = [
  'kill yourself',
  'kill urself',
  'go kill yourself',
  'go die in a fire',
  'neck yourself',
  'hang yourself',
  'drink bleach',
  'white power',
  'heil hitler',
  'gas the jews'
];

const PROFANITY_STEMS = [
  'fuck', 'fuk', 'fck', 'phuck', 'fuq',
  'motherfuck', 'motherfuk', 'mofo',
  'shit', 'shyt', 'bullshit', 'dipshit', 'horseshit', 'dogshit', 'shithead', 'shitty',
  'bitch', 'biatch', 'beyotch',
  'cunt',
  'bastard',
  'asshole', 'arsehole', 'dumbass', 'jackass', 'badass', 'smartass', 'fatass',
  'dickhead', 'cocksuck', 'whore', 'slut', 'wanker', 'douche', 'scumbag', 'goddamn',
  'blowjob', 'handjob', 'jackoff', 'jerkoff'
];

const PROFANITY_EXACT = new Set([
  'ass', 'asses', 'arse', 'arses', 'azz',
  'cock', 'cocks', 'dick', 'dicks', 'dck',
  'pussy', 'pussies', 'twat', 'twats', 'prick', 'pricks',
  'tits', 'titty', 'titties', 'boob', 'boobs',
  'crap', 'crappy', 'damn', 'dammit', 'damnit', 'piss', 'pissed', 'pissing',
  'hell', 'cum', 'cums', 'cumming', 'jizz',
  'porn', 'porno', 'hentai', 'nude', 'nudes', 'dildo', 'penis', 'vagina', 'clit',
  'rape', 'rapist', 'horny', 'boner', 'milf', 'thot', 'skank', 'bollocks',
  'wtf', 'stfu', 'gtfo', 'lmfao', 'omfg', 'fux', 'fuc', 'sht', 'btch', 'cnt'
]);

const URL_SCHEME_RE = /\b(?:https?|ftp|file):\/\/[^\s]*/i;
const URL_JS_RE = /\b(?:javascript|vbscript|data\s*:\s*text\/html)\s*:/i;
const URL_WWW_RE = /\bwww\.[a-z0-9-]+(?:\.[a-z0-9-]+)+/i;
const SCAM_DOMAIN_RE = /\b(?:discord\.gg|discord\.com\/invite|discordapp\.com\/invite|bit\.ly|tinyurl\.com|t\.me|grabify\.link|iplogger\.org|ngrok\.io|pastebin\.com|free-?robux|free-?nitro|free-?minecraft|free-?coins|voxelcoins-?free)\b/i;
const BARE_URL_RE = /\b[a-z0-9][a-z0-9-]{1,62}\.(?:com|net|org|io|gg|xyz|ru|cn|tk|ml|ga|cf|top|click|link|shop|site|online|club|vip|cc|ly|me|tv|info|biz|app|dev|co)(?:\/[^\s]*)?\b/i;

function foldHomoglyphs(str) {
  let out = '';
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    out += HOMOGLYPH_MAP[ch] || ch;
  }
  return out;
}

function collapseRepeats(str, maxRun) {
  if (!str) return '';
  let out = '';
  let prev = '';
  let run = 0;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === prev) {
      run++;
      if (run <= maxRun) out += ch;
    } else {
      prev = ch;
      run = 1;
      out += ch;
    }
  }
  return out;
}

const SEVERE_EXACT_COLLAPSED1 = new Set();
for (const w of SEVERE_EXACT) {
  if (w.length >= 3) SEVERE_EXACT_COLLAPSED1.add(collapseRepeats(w, 1));
}
const SEVERE_STEMS_COLLAPSED1 = SEVERE_STEMS.map((w) => collapseRepeats(w, 1));

const PROFANITY_EXACT_COLLAPSED1 = new Set();
for (const w of PROFANITY_EXACT) {
  if (w.length >= 3) PROFANITY_EXACT_COLLAPSED1.add(collapseRepeats(w, 1));
}
const PROFANITY_STEMS_COLLAPSED1 = PROFANITY_STEMS
  .filter((w) => w.length >= 4)
  .map((w) => collapseRepeats(w, 1));

function normalizeTokenVariants(raw) {
  let cleaned = foldHomoglyphs(String(raw || '').replace(ZERO_WIDTH_RE, ''));
  if (typeof cleaned.normalize === 'function') {
    cleaned = cleaned.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  }
  cleaned = cleaned.toLowerCase();
  let alphaOnly = '';
  let leetA = '';
  let leetB = '';
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (ch >= 'a' && ch <= 'z') {
      alphaOnly += ch;
      leetA += ch;
      leetB += ch;
    } else if (LEET_MAP[ch]) {
      leetA += LEET_MAP[ch];
      leetB += ch === '1' ? 'l' : LEET_MAP[ch];
    }
  }
  return { alphaOnly, leetA, leetB };
}

function isUnsafeLink(text) {
  const cleaned = foldHomoglyphs(String(text || '').replace(ZERO_WIDTH_RE, ''));
  return (
    URL_SCHEME_RE.test(cleaned) ||
    URL_JS_RE.test(cleaned) ||
    URL_WWW_RE.test(cleaned) ||
    SCAM_DOMAIN_RE.test(cleaned) ||
    BARE_URL_RE.test(cleaned)
  );
}

function isSevereWord(variants) {
  if (variants.alphaOnly && SAFE_WORDS.has(variants.alphaOnly)) return false;
  const candidates = [variants.leetA, variants.leetB];
  for (let c = 0; c < candidates.length; c++) {
    const v = candidates[c];
    if (!v || SAFE_WORDS.has(v)) continue;
    const c2 = collapseRepeats(v, 2);
    const c1 = collapseRepeats(v, 1);
    if (SEVERE_EXACT.has(v) || SEVERE_EXACT.has(c2) || SEVERE_EXACT_COLLAPSED1.has(c1)) {
      return true;
    }
    for (let i = 0; i < SEVERE_STEMS.length; i++) {
      if (v.includes(SEVERE_STEMS[i]) || c2.includes(SEVERE_STEMS[i])) return true;
      if (SEVERE_STEMS_COLLAPSED1[i].length >= 5 && c1.includes(SEVERE_STEMS_COLLAPSED1[i])) return true;
    }
  }
  return false;
}

function isProfaneWord(variants) {
  if (variants.alphaOnly && SAFE_WORDS.has(variants.alphaOnly)) return false;
  const candidates = [variants.leetA, variants.leetB];
  for (let c = 0; c < candidates.length; c++) {
    const v = candidates[c];
    if (!v || SAFE_WORDS.has(v)) continue;
    const c2 = collapseRepeats(v, 2);
    const c1 = collapseRepeats(v, 1);
    if (PROFANITY_EXACT.has(v) || PROFANITY_EXACT.has(c2)) return true;
    if (v !== c1 && PROFANITY_EXACT_COLLAPSED1.has(c1)) return true;
    for (let i = 0; i < PROFANITY_STEMS.length; i++) {
      if (v.includes(PROFANITY_STEMS[i]) || c2.includes(PROFANITY_STEMS[i])) return true;
    }
    for (let i = 0; i < PROFANITY_STEMS_COLLAPSED1.length; i++) {
      if (v !== c1 && c1.includes(PROFANITY_STEMS_COLLAPSED1[i])) return true;
    }
  }
  return false;
}

function maskCoreToken(tok) {
  const m = tok.match(/^([.,?;:'"()[\]{}<>~]*)(.*?)([.,!?;:'"()[\]{}<>~]*)$/);
  if (!m) return '*'.repeat(Math.max(3, tok.length));
  if (!m[2]) return tok;
  return m[1] + '*'.repeat(m[2].length) + m[3];
}

function extractCoreToken(tok) {
  const m = tok.match(/^([.,?;:'"()[\]{}<>~]*)(.*?)([.,!?;:'"()[\]{}<>~]*)$/);
  return m ? m[2] : tok;
}

export function filterNoteText(rawText, maxLen = MAX_INVITE_MESSAGE_LEN) {
  const input = String(rawText == null ? '' : rawText)
    .replace(ZERO_WIDTH_RE, '')
    .replace(/[\r\n\t\x00-\x1f]+/g, ' ')
    .trim();

  if (!input) {
    return { text: '', filtered: false, blocked: false, reason: null };
  }

  if (input.length > maxLen) {
    return {
      text: input.slice(0, maxLen),
      filtered: true,
      blocked: true,
      reason: 'max_length'
    };
  }

  if (isUnsafeLink(input)) {
    return { text: '', filtered: true, blocked: true, reason: 'unsafe_link' };
  }

  const phraseNorm = foldHomoglyphs(input)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  for (let i = 0; i < SEVERE_PHRASES.length; i++) {
    if (phraseNorm.includes(SEVERE_PHRASES[i])) {
      return { text: '', filtered: true, blocked: true, reason: 'hate_speech' };
    }
  }

  const parts = input.split(/(\s+)/);
  let filtered = false;
  for (let i = 0; i < parts.length; i++) {
    if (i % 2 === 1 || !parts[i]) continue;
    const core = extractCoreToken(parts[i]);
    const variants = normalizeTokenVariants(core);
    if (isSevereWord(variants)) {
      return { text: '', filtered: true, blocked: true, reason: 'severe_profanity' };
    }
    if (isProfaneWord(variants)) {
      parts[i] = maskCoreToken(parts[i]);
      filtered = true;
    }
  }

  return {
    text: parts.join(''),
    filtered,
    blocked: false,
    reason: filtered ? 'profanity_masked' : null
  };
}

// ---------------------------------------------------------------------------
// HTTP / CORS / CSRF / Auth / DB Helpers
// ---------------------------------------------------------------------------

function isAllowedOrigin(origin, request) {
  if (!origin || typeof origin !== 'string') return false;
  if (PRODUCTION_ALLOWED_ORIGINS.has(origin)) return true;
  if (/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/.test(origin)) return true;
  if (request && request.url) {
    try {
      const reqOrigin = new URL(request.url).origin;
      if (reqOrigin && reqOrigin !== 'null' && origin === reqOrigin) return true;
    } catch (_) {}
  }
  return false;
}

function validateCsrfOrigin(request) {
  if (!request || !request.headers) return true;
  const origin = request.headers.get('Origin') || request.headers.get('origin');
  if (origin) {
    return isAllowedOrigin(origin, request);
  }
  const secFetchSite = String(request.headers.get('Sec-Fetch-Site') || '').toLowerCase();
  if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
    return false;
  }
  return true;
}

function buildCorsHeaders(request, extraHeaders = null) {
  const origin = request && request.headers ? (request.headers.get('Origin') || request.headers.get('origin')) : null;
  const headers = {
    ...SECURITY_HEADERS,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, Last-Event-ID',
    'Vary': 'Origin',
    ...(extraHeaders || {})
  };
  if (origin && isAllowedOrigin(origin, request)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Credentials'] = 'true';
  }
  return headers;
}

function jsonResponse(request, payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...buildCorsHeaders(request)
    }
  });
}

function getDb(context) {
  return context && context.env && context.env.DB ? context.env.DB : null;
}

const FORBIDDEN_JSON_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function utf8ByteLength(str) {
  return new TextEncoder().encode(String(str)).length;
}

function parseJsonSafe(raw) {
  return JSON.parse(raw, (key, value) => (FORBIDDEN_JSON_KEYS.has(key) ? undefined : value));
}

function parseCookies(headerValue) {
  const map = Object.create(null);
  if (!headerValue || typeof headerValue !== 'string') return map;
  const pairs = headerValue.split(';');
  for (let i = 0; i < pairs.length; i++) {
    const part = pairs[i].trim();
    if (!part) continue;
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (key && !FORBIDDEN_JSON_KEYS.has(key)) {
      try {
        map[key] = decodeURIComponent(val);
      } catch (_) {
        map[key] = val;
      }
    }
  }
  return map;
}

function extractSessionToken(request) {
  if (!request || !request.headers) return null;
  const authHeader = request.headers.get('Authorization') || request.headers.get('authorization');
  if (authHeader && typeof authHeader === 'string') {
    const match = authHeader.match(/^Bearer\s+([A-Za-z0-9._-]{16,256})$/i);
    if (match) return match[1];
  }
  const cookieHeader = request.headers.get('Cookie') || request.headers.get('cookie');
  if (cookieHeader) {
    const cookies = parseCookies(cookieHeader);
    const token = cookies[SESSION_COOKIE_NAME];
    if (token && /^[A-Za-z0-9._-]{16,256}$/.test(token)) {
      return token;
    }
  }
  return null;
}

function bytesToHex(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function randomHex(byteLength) {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

async function sha256Hex(text) {
  const data = new TextEncoder().encode(String(text));
  const digest = await crypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

function cleanText(val, maxLen, fallback = '') {
  const s = String(val == null ? '' : val)
    .replace(ZERO_WIDTH_RE, '')
    .replace(/[\r\n\t\x00-\x1f]+/g, ' ')
    .trim()
    .slice(0, maxLen);
  return s || fallback;
}

function rowsOf(res) {
  if (Array.isArray(res && res.results)) return res.results;
  if (Array.isArray(res)) return res;
  return [];
}

function checkInviteMemoryRateLimit(userId, now) {
  if (inviteRateBuckets.size > MAX_RATE_BUCKETS) {
    const cutoffAll = now - INVITE_RATE_WINDOW_MS;
    for (const [k, list] of inviteRateBuckets.entries()) {
      if (!list.length || list[list.length - 1] < cutoffAll) {
        inviteRateBuckets.delete(k);
      }
    }
    if (inviteRateBuckets.size > MAX_RATE_BUCKETS) {
      const firstKey = inviteRateBuckets.keys().next().value;
      if (firstKey !== undefined) inviteRateBuckets.delete(firstKey);
    }
  }
  let arr = inviteRateBuckets.get(userId);
  if (!arr) {
    arr = [];
    inviteRateBuckets.set(userId, arr);
  }
  const cutoff = now - INVITE_RATE_WINDOW_MS;
  while (arr.length > 0 && arr[0] < cutoff) arr.shift();
  if (arr.length >= INVITE_RATE_MAX_IN_WINDOW) {
    return { allowed: false, retryAfterMs: Math.max(1000, arr[0] + INVITE_RATE_WINDOW_MS - now) };
  }
  arr.push(now);
  return { allowed: true, retryAfterMs: 0 };
}

// ---------------------------------------------------------------------------
// MySQL Schema Initialization
// ---------------------------------------------------------------------------

async function ensureSchema(db) {
  if (initializedDbs.has(db)) return;

  await db.prepare(
    `CREATE TABLE IF NOT EXISTS ov_users (
      id VARCHAR(64) NOT NULL,
      username VARCHAR(32) NOT NULL,
      username_lower VARCHAR(32) NOT NULL,
      password_hash VARCHAR(128) NOT NULL,
      password_salt VARCHAR(64) NOT NULL,
      friend_code VARCHAR(16) NOT NULL,
      bio VARCHAR(280) NOT NULL DEFAULT '',
      avatar_skin LONGTEXT NOT NULL,
      cosmetics_json LONGTEXT NOT NULL,
      shop_json LONGTEXT NOT NULL,
      stats_json LONGTEXT NOT NULL,
      coins INT NOT NULL DEFAULT 0,
      xp INT NOT NULL DEFAULT 0,
      created_at BIGINT NOT NULL,
      last_seen_at BIGINT NOT NULL,
      current_room VARCHAR(16) NOT NULL DEFAULT '',
      PRIMARY KEY (id),
      UNIQUE KEY uniq_ov_users_username_lower (username_lower),
      UNIQUE KEY uniq_ov_users_friend_code (friend_code),
      INDEX idx_ov_users_last_seen (last_seen_at)
    )`
  ).run();

  await db.prepare(
    `CREATE TABLE IF NOT EXISTS ov_sessions (
      token_hash VARCHAR(128) NOT NULL,
      user_id VARCHAR(64) NOT NULL,
      expires_at BIGINT NOT NULL,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (token_hash),
      INDEX idx_ov_sessions_user (user_id),
      INDEX idx_ov_sessions_expires (expires_at)
    )`
  ).run();

  await db.prepare(
    `CREATE TABLE IF NOT EXISTS ov_friends (
      user_id VARCHAR(64) NOT NULL,
      friend_id VARCHAR(64) NOT NULL,
      status VARCHAR(16) NOT NULL DEFAULT 'accepted',
      created_at BIGINT NOT NULL,
      PRIMARY KEY (user_id, friend_id),
      INDEX idx_ov_friends_friend (friend_id)
    )`
  ).run();

  await db.prepare(
    `CREATE TABLE IF NOT EXISTS ov_blocked_users (
      user_id VARCHAR(64) NOT NULL,
      blocked_user_id VARCHAR(64) NOT NULL,
      blocked_username VARCHAR(32) NOT NULL DEFAULT '',
      created_at BIGINT NOT NULL,
      PRIMARY KEY (user_id, blocked_user_id),
      INDEX idx_ov_block_blocked (blocked_user_id)
    )`
  ).run();

  await db.prepare(
    `CREATE TABLE IF NOT EXISTS ov_direct_messages (
      id VARCHAR(64) NOT NULL,
      sender_id VARCHAR(64) NOT NULL,
      sender_username VARCHAR(32) NOT NULL,
      recipient_id VARCHAR(64) NOT NULL,
      recipient_username VARCHAR(32) NOT NULL,
      body VARCHAR(320) NOT NULL,
      filtered TINYINT NOT NULL DEFAULT 0,
      read_at BIGINT NOT NULL DEFAULT 0,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (id),
      INDEX idx_ov_dm_sender_created (sender_id, created_at),
      INDEX idx_ov_dm_recipient_created (recipient_id, created_at),
      INDEX idx_ov_dm_recipient_unread (recipient_id, read_at, created_at),
      INDEX idx_ov_dm_pair (sender_id, recipient_id, created_at)
    )`
  ).run();

  await db.prepare(
    `CREATE TABLE IF NOT EXISTS ov_presence (
      user_id VARCHAR(64) NOT NULL,
      username VARCHAR(32) NOT NULL,
      status VARCHAR(16) NOT NULL DEFAULT 'online',
      activity_text VARCHAR(120) NOT NULL DEFAULT '',
      world_mode VARCHAR(32) NOT NULL DEFAULT '',
      day_num INT NOT NULL DEFAULT 0,
      join_type VARCHAR(16) NULL DEFAULT NULL,
      join_target VARCHAR(64) NULL DEFAULT NULL,
      visibility VARCHAR(16) NOT NULL DEFAULT 'friends',
      updated_at BIGINT NOT NULL,
      PRIMARY KEY (user_id),
      INDEX idx_ov_presence_updated (updated_at),
      INDEX idx_ov_presence_status (status, updated_at)
    )`
  ).run();

  await db.prepare(
    `CREATE TABLE IF NOT EXISTS ov_world_invites (
      id VARCHAR(64) NOT NULL,
      from_user_id VARCHAR(64) NOT NULL,
      from_username VARCHAR(32) NOT NULL,
      to_user_id VARCHAR(64) NOT NULL,
      join_type VARCHAR(16) NOT NULL,
      join_target VARCHAR(64) NOT NULL,
      world_name VARCHAR(80) NOT NULL DEFAULT '',
      message VARCHAR(200) NOT NULL DEFAULT '',
      status VARCHAR(16) NOT NULL DEFAULT 'pending',
      expires_at BIGINT NOT NULL,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (id),
      INDEX idx_ov_invites_to_status (to_user_id, status, expires_at),
      INDEX idx_ov_invites_from_created (from_user_id, created_at),
      INDEX idx_ov_invites_expires (expires_at)
    )`
  ).run();

  initializedDbs.add(db);
}

// ---------------------------------------------------------------------------
// Auth, Friendship, Blocklist & Formatting Helpers
// ---------------------------------------------------------------------------

async function resolveAuthenticatedUser(request, db, now) {
  const rawToken = extractSessionToken(request);
  if (!rawToken) return null;
  const tokenHash = await sha256Hex(rawToken);
  const sess = await db.prepare(
    'SELECT token_hash, user_id, expires_at FROM ov_sessions WHERE token_hash = ?'
  ).bind(tokenHash).first();
  if (!sess) return null;
  if (Number(sess.expires_at) <= now) {
    await db.prepare('DELETE FROM ov_sessions WHERE token_hash = ?').bind(tokenHash).run();
    return null;
  }

  return db.prepare(
    `SELECT id, username, username_lower, friend_code, xp, last_seen_at, current_room
     FROM ov_users
     WHERE id = ?`
  ).bind(sess.user_id).first();
}

async function loadMutualBlockedSet(db, userId) {
  const blocked = new Set();
  const res = await db.prepare(
    'SELECT user_id, blocked_user_id FROM ov_blocked_users WHERE user_id = ? OR blocked_user_id = ?'
  ).bind(userId, userId).all();
  for (const r of rowsOf(res)) {
    if (!r) continue;
    if (r.user_id === userId && r.blocked_user_id) blocked.add(r.blocked_user_id);
    if (r.blocked_user_id === userId && r.user_id) blocked.add(r.user_id);
  }
  return blocked;
}

async function isMutuallyBlocked(db, userA, userB) {
  const aBlocksB = await db.prepare(
    'SELECT user_id FROM ov_blocked_users WHERE user_id = ? AND blocked_user_id = ?'
  ).bind(userA, userB).first();
  if (aBlocksB) return true;
  const bBlocksA = await db.prepare(
    'SELECT user_id FROM ov_blocked_users WHERE user_id = ? AND blocked_user_id = ?'
  ).bind(userB, userA).first();
  return Boolean(bBlocksA);
}

async function loadAcceptedMutualFriendIds(db, userId, blockedSet) {
  const outgoingRes = await db.prepare(
    'SELECT friend_id, status FROM ov_friends WHERE user_id = ?'
  ).bind(userId).all();
  const outgoingAccepted = new Set();
  for (const r of rowsOf(outgoingRes)) {
    if (r && r.friend_id && (r.status === 'accepted' || r.status === undefined)) {
      if (!blockedSet.has(r.friend_id)) outgoingAccepted.add(r.friend_id);
    }
  }
  if (outgoingAccepted.size === 0) return [];

  const incomingRes = await db.prepare(
    'SELECT user_id, status FROM ov_friends WHERE friend_id = ?'
  ).bind(userId).all();
  const mutual = [];
  for (const r of rowsOf(incomingRes)) {
    if (
      r &&
      r.user_id &&
      (r.status === 'accepted' || r.status === undefined) &&
      outgoingAccepted.has(r.user_id) &&
      !blockedSet.has(r.user_id)
    ) {
      mutual.push(r.user_id);
    }
  }
  return mutual;
}

async function isAcceptedMutualFriend(db, userA, userB) {
  const ab = await db.prepare(
    'SELECT status FROM ov_friends WHERE user_id = ? AND friend_id = ?'
  ).bind(userA, userB).first();
  if (!ab || (ab.status && ab.status !== 'accepted')) return false;
  const ba = await db.prepare(
    'SELECT status FROM ov_friends WHERE user_id = ? AND friend_id = ?'
  ).bind(userB, userA).first();
  return Boolean(ba && (!ba.status || ba.status === 'accepted'));
}

function formatPresenceRow(row, now, isSelf = false) {
  if (!row) return null;
  const updatedAt = Number(row.updated_at) || 0;
  const fresh = (now - updatedAt) < PRESENCE_ONLINE_WINDOW_MS;
  const rawStatus = VALID_STATUSES.has(row.status) ? row.status : 'offline';
  const effectiveStatus = (rawStatus === 'offline' || !fresh) ? 'offline' : rawStatus;
  const visibility = VALID_VISIBILITIES.has(row.visibility) ? row.visibility : 'friends';

  const out = {
    userId: row.user_id,
    username: row.username || '',
    status: effectiveStatus,
    online: effectiveStatus !== 'offline',
    activityText: effectiveStatus === 'offline' ? '' : (row.activity_text || ''),
    worldMode: effectiveStatus === 'offline' ? '' : (row.world_mode || ''),
    dayNum: effectiveStatus === 'offline' ? 0 : (Number(row.day_num) || 0),
    joinType: (effectiveStatus !== 'offline' && row.join_type && VALID_JOIN_TYPES.has(row.join_type))
      ? row.join_type
      : null,
    joinTarget: (effectiveStatus !== 'offline' && row.join_type && row.join_target)
      ? row.join_target
      : null,
    updatedAt
  };
  if (isSelf) {
    out.visibility = visibility;
  }
  return out;
}

function formatInviteRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    fromUserId: row.from_user_id,
    fromUsername: row.from_username || '',
    toUserId: row.to_user_id,
    joinType: row.join_type,
    joinTarget: row.join_target,
    worldName: row.world_name || '',
    message: row.message || '',
    status: row.status || 'pending',
    expiresAt: Number(row.expires_at) || 0,
    createdAt: Number(row.created_at) || 0
  };
}

function formatDmMetaRow(row) {
  const body = String(row.body || '');
  return {
    id: row.id,
    senderId: row.sender_id,
    senderUsername: row.sender_username || '',
    body,
    preview: body.length > 90 ? `${body.slice(0, 87)}...` : body,
    filtered: Boolean(Number(row.filtered)),
    readAt: Number(row.read_at) || 0,
    createdAt: Number(row.created_at) || 0
  };
}

// ---------------------------------------------------------------------------
// Consolidated Delta Snapshot (strictly read-only for GET & SSE)
// ---------------------------------------------------------------------------

async function buildPresenceSnapshot(db, me, sinceMs, now) {
  const blockedSet = await loadMutualBlockedSet(db, me.id);
  const mutualFriendIds = await loadAcceptedMutualFriendIds(db, me.id, blockedSet);

  // 1. Online/active accepted mutual friends (hiding invisible, offline, stale, blocked)
  // Batched SQL IN (...) lookup — eliminates N+1 per-friend DB queries during SSE/polling.
  const friends = [];
  if (mutualFriendIds.length > 0) {
    const placeholders = mutualFriendIds.map(() => '?').join(', ');
    const presRes = await db.prepare(
      `SELECT user_id, username, status, activity_text, world_mode, day_num,
              join_type, join_target, visibility, updated_at
       FROM ov_presence
       WHERE user_id IN (${placeholders}) AND visibility <> 'invisible'`
    ).bind(...mutualFriendIds).all();

    for (const pRow of rowsOf(presRes)) {
      if (!pRow || pRow.visibility === 'invisible') continue;
      const formatted = formatPresenceRow(pRow, now, false);
      if (!formatted || !formatted.online) continue;
      friends.push(formatted);
    }
  }
  friends.sort((a, b) => b.updatedAt - a.updatedAt);

  // Caller's own presence record
  const selfRow = await db.prepare(
    `SELECT user_id, username, status, activity_text, world_mode, day_num,
            join_type, join_target, visibility, updated_at
     FROM ov_presence
     WHERE user_id = ?`
  ).bind(me.id).first();
  const selfPresence = selfRow ? formatPresenceRow(selfRow, now, true) : null;

  // 2. Pending incoming world invites (not expired, excluding blocked senders)
  const invRes = await db.prepare(
    `SELECT id, from_user_id, from_username, to_user_id, join_type, join_target,
            world_name, message, status, expires_at, created_at
     FROM ov_world_invites
     WHERE to_user_id = ? AND status = 'pending' AND expires_at > ?
     ORDER BY created_at DESC
     LIMIT 25`
  ).bind(me.id, now).all();

  const invites = [];
  for (const r of rowsOf(invRes)) {
    if (!r || blockedSet.has(r.from_user_id)) continue;
    invites.push(formatInviteRow(r));
  }

  // 3. Unread DM count & latest incoming DM metadata since ?since=<ms> (single query)
  const unreadRes = await db.prepare(
    `SELECT id, sender_id, sender_username, body, filtered, read_at, created_at
     FROM ov_direct_messages
     WHERE recipient_id = ? AND read_at = 0
     ORDER BY created_at DESC
     LIMIT 100`
  ).bind(me.id).all();

  let unreadCount = 0;
  const latestDms = [];
  const unreadRows = rowsOf(unreadRes);
  for (let i = 0; i < unreadRows.length; i++) {
    const r = unreadRows[i];
    if (!r || blockedSet.has(r.sender_id)) continue;
    unreadCount++;
    if (latestDms.length < 20 && Number(r.created_at) > sinceMs) {
      latestDms.push(formatDmMetaRow(r));
    }
  }
  latestDms.reverse(); // chronological order for client toast/chat display

  const maxDmTs = latestDms.length > 0 ? latestDms[latestDms.length - 1].createdAt : sinceMs;

  return {
    self: selfPresence,
    friends,
    invites,
    dms: {
      unreadCount,
      latest: latestDms
    },
    cursor: Math.max(now, maxDmTs),
    serverTime: now
  };
}

// ---------------------------------------------------------------------------
// SSE Helper (Burst Stream)
// ---------------------------------------------------------------------------

function sleepWithAbort(ms, signal) {
  return new Promise((resolve) => {
    if (signal && signal.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      if (signal && onAbort) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

function encodeSseEvent(eventName, id, payload) {
  let out = '';
  if (id !== undefined && id !== null) out += `id: ${id}\n`;
  if (eventName) out += `event: ${eventName}\n`;
  out += `data: ${JSON.stringify(payload)}\n\n`;
  return out;
}

function createSseResponse(request, db, me, initialSinceMs) {
  const encoder = new TextEncoder();
  const signal = request && request.signal ? request.signal : null;
  let closed = false;

  const stream = new ReadableStream({
    async start(controller) {
      const safeEnqueue = (str) => {
        if (closed) return false;
        try {
          controller.enqueue(encoder.encode(str));
          return true;
        } catch (_) {
          closed = true;
          return false;
        }
      };

      const startedAt = Date.now();
      let dmCursor = initialSinceMs;
      let prevFriendsSig = null;
      let prevUnreadCount = -1;
      const seenInviteIds = new Set();

      safeEnqueue('retry: 3000\n\n');

      try {
        while (!closed && !(signal && signal.aborted)) {
          const tickNow = Date.now();
          const snap = await buildPresenceSnapshot(db, me, dmCursor, tickNow);
          let emittedAny = false;

          // Emit presence event on first tick or whenever active friends change
          const friendsSig = JSON.stringify(snap.friends);
          if (friendsSig !== prevFriendsSig) {
            prevFriendsSig = friendsSig;
            if (!safeEnqueue(encodeSseEvent('presence', tickNow, {
              self: snap.self,
              friends: snap.friends,
              serverTime: tickNow
            }))) break;
            emittedAny = true;
          }

          // Emit invite event on first tick if pending invites exist, or when new invites arrive
          const newInvites = [];
          for (let i = 0; i < snap.invites.length; i++) {
            const inv = snap.invites[i];
            if (!seenInviteIds.has(inv.id)) {
              seenInviteIds.add(inv.id);
              newInvites.push(inv);
            }
          }
          if (newInvites.length > 0) {
            if (!safeEnqueue(encodeSseEvent('invite', tickNow, {
              invites: snap.invites,
              newInvites,
              serverTime: tickNow
            }))) break;
            emittedAny = true;
          }

          // Emit dm event when unread count changes or new DMs arrive
          if (snap.dms.latest.length > 0 || snap.dms.unreadCount !== prevUnreadCount) {
            prevUnreadCount = snap.dms.unreadCount;
            if (snap.dms.latest.length > 0) {
              const newestTs = snap.dms.latest[snap.dms.latest.length - 1].createdAt;
              if (newestTs > dmCursor) dmCursor = newestTs;
            }
            if (!safeEnqueue(encodeSseEvent('dm', tickNow, {
              unreadCount: snap.dms.unreadCount,
              latest: snap.dms.latest,
              serverTime: tickNow
            }))) break;
            emittedAny = true;
          }

          if (!emittedAny) {
            if (!safeEnqueue(`: ping ${tickNow}\n\n`)) break;
          }

          const elapsed = Date.now() - startedAt;
          if (elapsed + ssePollIntervalMs > sseMaxDurationMs) {
            break;
          }

          await sleepWithAbort(ssePollIntervalMs, signal);
        }

        const endNow = Date.now();
        safeEnqueue(encodeSseEvent('reconnect', endNow, {
          cursor: Math.max(dmCursor, endNow),
          serverTime: endNow
        }));
      } catch (err) {
        console.error('[api/presence SSE]', err && err.message ? err.message : err);
        safeEnqueue(encodeSseEvent('error', Date.now(), { error: 'Stream interrupted' }));
      } finally {
        if (!closed) {
          closed = true;
          try { controller.close(); } catch (_) {}
        }
      }
    },
    cancel() {
      closed = true;
    }
  });

  return new Response(stream, {
    status: 200,
    headers: buildCorsHeaders(request, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-store, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no'
    })
  });
}

// ---------------------------------------------------------------------------
// HTTP Handlers
// ---------------------------------------------------------------------------

export async function OPTIONS(request) {
  return new Response(null, { status: 204, headers: buildCorsHeaders(request) });
}

export async function GET(request, context) {
  const db = getDb(context);
  const now = Date.now();
  if (!db) {
    return jsonResponse(request, {
      ok: false,
      dbAvailable: false,
      error: 'Database binding (env.DB) is unavailable'
    }, 503);
  }

  let url;
  try {
    url = new URL(request.url);
  } catch (_) {
    return jsonResponse(request, { ok: false, error: 'Invalid request URL' }, 400);
  }

  try {
    await ensureSchema(db);
    const me = await resolveAuthenticatedUser(request, db, now);
    if (!me) {
      return jsonResponse(request, { ok: false, error: 'Authentication required' }, 401);
    }

    const sinceParam = url.searchParams.get('since');
    const lastEventId = request.headers ? request.headers.get('Last-Event-ID') : null;
    const rawSince = sinceParam !== null ? sinceParam : lastEventId;
    const parsedSince = rawSince !== null && rawSince !== '' ? Number(rawSince) : 0;
    const sinceMs = Number.isFinite(parsedSince) && parsedSince > 0 ? Math.floor(parsedSince) : 0;

    const wantStream = url.searchParams.get('stream') === '1' || url.searchParams.get('stream') === 'true';
    if (wantStream) {
      return createSseResponse(request, db, me, sinceMs);
    }

    const snapshot = await buildPresenceSnapshot(db, me, sinceMs, now);
    return jsonResponse(request, {
      ok: true,
      ...snapshot
    }, 200);
  } catch (err) {
    console.error('[api/presence GET]', err && err.message ? err.message : err);
    return jsonResponse(request, {
      ok: false,
      error: 'Internal server error'
    }, 500);
  }
}

export async function POST(request, context) {
  if (!validateCsrfOrigin(request)) {
    return jsonResponse(request, { ok: false, error: 'Cross-origin request rejected' }, 403);
  }

  const db = getDb(context);
  const now = Date.now();
  if (!db) {
    return jsonResponse(request, {
      ok: false,
      dbAvailable: false,
      error: 'Database binding (env.DB) is unavailable'
    }, 503);
  }

  const cl = request && request.headers ? Number(request.headers.get('Content-Length') || 0) : 0;
  if (Number.isFinite(cl) && cl > MAX_BODY_BYTES) {
    return jsonResponse(request, { ok: false, error: 'Request payload too large' }, 413);
  }

  let body;
  try {
    const text = await request.text();
    if (text && utf8ByteLength(text) > MAX_BODY_BYTES) {
      return jsonResponse(request, { ok: false, error: 'Request payload too large' }, 413);
    }
    body = text && text.trim() ? parseJsonSafe(text) : null;
  } catch (_) {
    return jsonResponse(request, { ok: false, error: 'Invalid JSON request body' }, 400);
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return jsonResponse(request, { ok: false, error: 'Request body must be a JSON object' }, 400);
  }

  try {
    await ensureSchema(db);
    const me = await resolveAuthenticatedUser(request, db, now);
    if (!me) {
      return jsonResponse(request, { ok: false, error: 'Authentication required' }, 401);
    }

    const action = cleanText(body.action, 32, 'heartbeat').toLowerCase();

    // -----------------------------------------------------------------------
    // Action: heartbeat
    // -----------------------------------------------------------------------
    if (action === 'heartbeat') {
      const existing = await db.prepare(
        `SELECT status, activity_text, world_mode, day_num, join_type, join_target, visibility
         FROM ov_presence
         WHERE user_id = ?`
      ).bind(me.id).first();

      const statusRaw = body.status !== undefined ? String(body.status).trim().toLowerCase() : 'online';
      if (!VALID_STATUSES.has(statusRaw)) {
        return jsonResponse(request, {
          ok: false,
          error: 'Invalid status value. Allowed: online, in_world, in_realm, away, offline'
        }, 400);
      }

      let visibility = existing && VALID_VISIBILITIES.has(existing.visibility) ? existing.visibility : 'friends';
      if (body.visibility !== undefined && body.visibility !== null && body.visibility !== '') {
        const visRaw = String(body.visibility).trim().toLowerCase();
        if (!VALID_VISIBILITIES.has(visRaw)) {
          return jsonResponse(request, {
            ok: false,
            error: 'Invalid visibility value. Allowed: friends, public, invisible'
          }, 400);
        }
        visibility = visRaw;
      }

      let activityText = '';
      const rawActivity = body.activity_text !== undefined ? body.activity_text : body.activityText;
      if (statusRaw !== 'offline' && rawActivity !== undefined && rawActivity !== null) {
        if (typeof rawActivity !== 'string') {
          return jsonResponse(request, { ok: false, error: 'activity_text must be a string' }, 400);
        }
        const filteredAct = filterNoteText(rawActivity, MAX_ACTIVITY_LEN);
        if (filteredAct.blocked) {
          return jsonResponse(request, {
            ok: false,
            blocked: true,
            reason: filteredAct.reason,
            error: filteredAct.reason === 'max_length'
              ? `activity_text exceeds ${MAX_ACTIVITY_LEN} characters`
              : 'activity_text rejected by safety filter'
          }, 400);
        }
        activityText = filteredAct.text;
      }

      let worldMode = '';
      const rawMode = body.world_mode !== undefined ? body.world_mode : body.worldMode;
      if (statusRaw !== 'offline' && rawMode !== undefined && rawMode !== null) {
        if (typeof rawMode !== 'string') {
          return jsonResponse(request, { ok: false, error: 'world_mode must be a string' }, 400);
        }
        if (rawMode.trim().length > MAX_WORLD_MODE_LEN) {
          return jsonResponse(request, { ok: false, error: `world_mode exceeds ${MAX_WORLD_MODE_LEN} characters` }, 400);
        }
        worldMode = cleanText(rawMode, MAX_WORLD_MODE_LEN, '').replace(/[^A-Za-z0-9 _-]/g, '');
      }

      let dayNum = 0;
      const rawDay = body.day_num !== undefined ? body.day_num : body.dayNum;
      if (statusRaw !== 'offline' && rawDay !== undefined && rawDay !== null && rawDay !== '') {
        const n = Number(rawDay);
        if (!Number.isFinite(n) || n < 0 || n > MAX_DAY_NUM) {
          return jsonResponse(request, { ok: false, error: `day_num must be an integer between 0 and ${MAX_DAY_NUM}` }, 400);
        }
        dayNum = Math.floor(n);
      }

      let joinType = null;
      let joinTarget = null;
      const rawJoinType = body.join_type !== undefined ? body.join_type : body.joinType;
      const rawJoinTarget = body.join_target !== undefined ? body.join_target : body.joinTarget;

      if (statusRaw !== 'offline' && rawJoinType !== undefined && rawJoinType !== null && rawJoinType !== '') {
        const jt = String(rawJoinType).trim().toLowerCase();
        if (!VALID_JOIN_TYPES.has(jt)) {
          return jsonResponse(request, {
            ok: false,
            error: 'Invalid join_type value. Allowed: room, realm, visit, or null'
          }, 400);
        }
        const targetClean = typeof rawJoinTarget === 'string' ? rawJoinTarget.trim() : '';
        if (!targetClean || !JOIN_TARGET_RE.test(targetClean)) {
          return jsonResponse(request, {
            ok: false,
            error: 'join_target must be 1-64 alphanumeric, dash, or underscore characters when join_type is set'
          }, 400);
        }
        joinType = jt;
        joinTarget = targetClean.slice(0, MAX_JOIN_TARGET_LEN);
      }

      await db.prepare(
        `INSERT INTO ov_presence (
          user_id, username, status, activity_text, world_mode, day_num,
          join_type, join_target, visibility, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          username = VALUES(username),
          status = VALUES(status),
          activity_text = VALUES(activity_text),
          world_mode = VALUES(world_mode),
          day_num = VALUES(day_num),
          join_type = VALUES(join_type),
          join_target = VALUES(join_target),
          visibility = VALUES(visibility),
          updated_at = VALUES(updated_at)`
      ).bind(
        me.id,
        me.username,
        statusRaw,
        activityText,
        worldMode,
        dayNum,
        joinType,
        joinTarget,
        visibility,
        now
      ).run();

      // Keep ov_users synchronized without leaking invisible users as online
      if (statusRaw === 'offline' || visibility === 'invisible') {
        await db.prepare('UPDATE ov_users SET current_room = ? WHERE id = ?')
          .bind('', me.id)
          .run();
      } else {
        const roomCode = joinType === 'room' ? String(joinTarget || '').toUpperCase().slice(0, 16) : '';
        await db.prepare('UPDATE ov_users SET last_seen_at = ?, current_room = ? WHERE id = ?')
          .bind(now, roomCode, me.id)
          .run();
      }

      const savedPresence = formatPresenceRow({
        user_id: me.id,
        username: me.username,
        status: statusRaw,
        activity_text: activityText,
        world_mode: worldMode,
        day_num: dayNum,
        join_type: joinType,
        join_target: joinTarget,
        visibility,
        updated_at: now
      }, now, true);

      return jsonResponse(request, {
        ok: true,
        action: 'heartbeat',
        presence: savedPresence,
        serverTime: now
      }, 200);
    }

    // -----------------------------------------------------------------------
    // Action: send_invite
    // -----------------------------------------------------------------------
    if (action === 'send_invite') {
      const toUserIdRaw = cleanText(body.to_user_id !== undefined ? body.to_user_id : body.toUserId, 64, '');
      const toUsernameRaw = cleanText(body.to || body.toUsername || body.username, 32, '');

      let recipient = null;
      if (toUserIdRaw) {
        recipient = await db.prepare(
          'SELECT id, username FROM ov_users WHERE id = ?'
        ).bind(toUserIdRaw).first();
      } else if (toUsernameRaw) {
        recipient = await db.prepare(
          'SELECT id, username FROM ov_users WHERE username_lower = ?'
        ).bind(toUsernameRaw.toLowerCase()).first();
      } else {
        return jsonResponse(request, { ok: false, error: 'Recipient to_user_id or username is required' }, 400);
      }

      if (!recipient) {
        return jsonResponse(request, { ok: false, error: 'Player not found' }, 404);
      }
      if (recipient.id === me.id) {
        return jsonResponse(request, { ok: false, error: 'Cannot invite yourself' }, 400);
      }

      // Mutual blocklist check (either direction)
      if (await isMutuallyBlocked(db, me.id, recipient.id)) {
        return jsonResponse(request, {
          ok: false,
          code: 'BLOCKED',
          error: 'Cannot send invite to this player'
        }, 403);
      }

      // Friend-only enforcement: must be accepted mutual friends
      if (!(await isAcceptedMutualFriend(db, me.id, recipient.id))) {
        return jsonResponse(request, {
          ok: false,
          code: 'NOT_FRIENDS',
          error: 'You can only send world invites to accepted friends'
        }, 403);
      }

      // Validate join_type & join_target
      const rawJoinType = body.join_type !== undefined ? body.join_type : body.joinType;
      const joinType = typeof rawJoinType === 'string' ? rawJoinType.trim().toLowerCase() : '';
      if (!VALID_JOIN_TYPES.has(joinType)) {
        return jsonResponse(request, {
          ok: false,
          error: 'Invalid join_type. Allowed: room, realm, visit'
        }, 400);
      }

      const rawJoinTarget = body.join_target !== undefined ? body.join_target : body.joinTarget;
      const joinTarget = typeof rawJoinTarget === 'string' ? rawJoinTarget.trim() : '';
      if (!joinTarget || !JOIN_TARGET_RE.test(joinTarget)) {
        return jsonResponse(request, {
          ok: false,
          error: 'join_target must be 1-64 alphanumeric, dash, or underscore characters'
        }, 400);
      }

      // Moderate world_name and optional invite note
      const rawWorldName = body.world_name !== undefined ? body.world_name : (body.worldName !== undefined ? body.worldName : '');
      if (rawWorldName !== null && rawWorldName !== undefined && typeof rawWorldName !== 'string') {
        return jsonResponse(request, { ok: false, error: 'world_name must be a string' }, 400);
      }
      const worldNameFilter = filterNoteText(rawWorldName || '', MAX_WORLD_NAME_LEN);
      if (worldNameFilter.blocked) {
        return jsonResponse(request, {
          ok: false,
          blocked: true,
          reason: worldNameFilter.reason,
          error: 'World name blocked by safety filter'
        }, 400);
      }

      const rawMessage = body.message !== undefined ? body.message : (body.note !== undefined ? body.note : '');
      const msgFilter = filterNoteText(rawMessage, MAX_INVITE_MESSAGE_LEN);
      if (msgFilter.blocked) {
        let errText = 'Invite note blocked by safety filter.';
        if (msgFilter.reason === 'max_length') {
          errText = `Invite note exceeds maximum length of ${MAX_INVITE_MESSAGE_LEN} characters.`;
        } else if (msgFilter.reason === 'unsafe_link') {
          errText = 'External URLs and scam links are not allowed in invites.';
        } else if (msgFilter.reason === 'severe_profanity' || msgFilter.reason === 'hate_speech') {
          errText = 'Invite note blocked due to severe profanity or hate speech.';
        }
        return jsonResponse(request, {
          ok: false,
          blocked: true,
          reason: msgFilter.reason,
          error: errText
        }, 400);
      }

      // Enforce invite rate limit (10/min in-memory + DB sliding window)
      const memLimit = checkInviteMemoryRateLimit(me.id, now);
      if (!memLimit.allowed) {
        return jsonResponse(request, {
          ok: false,
          code: 'RATE_LIMITED',
          retryAfterMs: memLimit.retryAfterMs,
          error: 'Too many invites sent. Please wait a minute before inviting again.'
        }, 429);
      }

      const windowStart = now - INVITE_RATE_WINDOW_MS;
      const recentRow = await db.prepare(
        'SELECT COUNT(*) AS cnt FROM ov_world_invites WHERE from_user_id = ? AND created_at >= ?'
      ).bind(me.id, windowStart).first();
      const recentCount = Number(recentRow && recentRow.cnt) || 0;
      if (recentCount >= INVITE_RATE_MAX_IN_WINDOW) {
        return jsonResponse(request, {
          ok: false,
          code: 'RATE_LIMITED',
          retryAfterMs: 5000,
          error: 'Too many invites sent. Please wait a minute before inviting again.'
        }, 429);
      }

      const inviteId = `inv_${randomHex(10)}`;
      const expiresAt = now + INVITE_TTL_MS;
      const worldName = worldNameFilter.text || (joinType === 'realm' ? 'Realm' : 'OpenVoxel World');
      const noteText = msgFilter.text;

      await db.prepare(
        `INSERT INTO ov_world_invites (
          id, from_user_id, from_username, to_user_id, join_type, join_target,
          world_name, message, status, expires_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        inviteId,
        me.id,
        me.username,
        recipient.id,
        joinType,
        joinTarget,
        worldName,
        noteText,
        'pending',
        expiresAt,
        now
      ).run();

      const invite = formatInviteRow({
        id: inviteId,
        from_user_id: me.id,
        from_username: me.username,
        to_user_id: recipient.id,
        join_type: joinType,
        join_target: joinTarget,
        world_name: worldName,
        message: noteText,
        status: 'pending',
        expires_at: expiresAt,
        created_at: now
      });

      return jsonResponse(request, {
        ok: true,
        action: 'send_invite',
        invite,
        filtered: Boolean(msgFilter.filtered || worldNameFilter.filtered),
        serverTime: now
      }, 201);
    }

    // -----------------------------------------------------------------------
    // Action: respond_invite
    // -----------------------------------------------------------------------
    if (action === 'respond_invite') {
      const inviteId = cleanText(
        body.invite_id !== undefined ? body.invite_id : (body.inviteId !== undefined ? body.inviteId : body.id),
        64,
        ''
      );
      if (!inviteId) {
        return jsonResponse(request, { ok: false, error: 'invite_id is required' }, 400);
      }

      let decision = cleanText(
        body.response !== undefined ? body.response : (body.status !== undefined ? body.status : body.decision),
        16,
        ''
      ).toLowerCase();
      if (decision === 'accept') decision = 'accepted';
      if (decision === 'decline') decision = 'declined';
      if (!VALID_INVITE_DECISIONS.has(decision)) {
        return jsonResponse(request, { ok: false, error: 'Invalid response. Allowed: accepted, declined' }, 400);
      }

      const invite = await db.prepare(
        `SELECT id, from_user_id, from_username, to_user_id, join_type, join_target,
                world_name, message, status, expires_at, created_at
         FROM ov_world_invites
         WHERE id = ?`
      ).bind(inviteId).first();

      if (!invite) {
        return jsonResponse(request, { ok: false, error: 'Invite not found' }, 404);
      }

      // Strict recipient-only authorization check
      if (invite.to_user_id !== me.id) {
        return jsonResponse(request, {
          ok: false,
          code: 'FORBIDDEN',
          error: 'Only the invite recipient can respond to this invite'
        }, 403);
      }

      // Check expiry
      if (Number(invite.expires_at) <= now) {
        if (invite.status === 'pending') {
          await db.prepare(
            'UPDATE ov_world_invites SET status = ? WHERE id = ? AND to_user_id = ?'
          ).bind('expired', invite.id, me.id).run();
        }
        return jsonResponse(request, {
          ok: false,
          code: 'INVITE_EXPIRED',
          error: 'This invite has expired'
        }, 410);
      }

      if (invite.status !== 'pending') {
        return jsonResponse(request, {
          ok: false,
          code: 'ALREADY_RESPONDED',
          error: `Invite was already ${invite.status}`
        }, 409);
      }

      // Re-check mutual blocklist before allowing accept
      if (decision === 'accepted' && (await isMutuallyBlocked(db, me.id, invite.from_user_id))) {
        return jsonResponse(request, {
          ok: false,
          code: 'BLOCKED',
          error: 'Cannot accept invite from a blocked player'
        }, 403);
      }

      await db.prepare(
        'UPDATE ov_world_invites SET status = ? WHERE id = ? AND to_user_id = ?'
      ).bind(decision, invite.id, me.id).run();

      const updated = formatInviteRow({ ...invite, status: decision });
      return jsonResponse(request, {
        ok: true,
        action: 'respond_invite',
        invite: updated,
        serverTime: now
      }, 200);
    }

    return jsonResponse(request, {
      ok: false,
      error: `Unsupported action "${action}". Allowed: heartbeat, send_invite, respond_invite`
    }, 400);
  } catch (err) {
    console.error('[api/presence POST]', err && err.message ? err.message : err);
    return jsonResponse(request, {
      ok: false,
      error: 'Internal server error'
    }, 500);
  }
}

export async function PUT(request) {
  return jsonResponse(request, { ok: false, error: 'Method not allowed' }, 405, {
    Allow: 'GET, POST, OPTIONS'
  });
}

export async function DELETE(request) {
  return jsonResponse(request, { ok: false, error: 'Method not allowed' }, 405, {
    Allow: 'GET, POST, OPTIONS'
  });
}
