// Spacefast Function: /api/gallery
// Community Skin & Blueprint Gallery backed by env.DB (MySQL) with curated day-one auto-seeding.

const SESSION_COOKIE_NAME = 'ov_session';
const MAX_PAYLOAD_BYTES = 262144; // 256 KB
const MAX_BODY_BYTES = 327680; // 320 KB
const VALID_KINDS = new Set(['skin', 'blueprint']);
const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const RASTER_DATA_URL_RE = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/i;
const DOWNLOAD_COOLDOWN_MS = 30 * 1000;
const MAX_DOWNLOAD_BUCKETS = 2000;

const initializedDbs = new WeakSet();
const downloadBuckets = new Map();

function isAllowedOrigin(origin, request) {
  if (!origin || typeof origin !== 'string') return false;
  let parsed;
  try {
    parsed = new URL(origin);
  } catch (_) {
    return false;
  }
  if (parsed.origin === 'https://openvoxel.space.fast') return true;
  if (
    parsed.protocol === 'http:' &&
    (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1' || parsed.hostname === '[::1]')
  ) {
    return true;
  }
  try {
    if (request && request.url && parsed.origin === new URL(request.url).origin) {
      return true;
    }
  } catch (_) {}
  return false;
}

function validateCsrfOrigin(request) {
  if (!request || !request.headers) return true;
  const origin = request.headers.get('Origin') || request.headers.get('origin');
  if (origin && !isAllowedOrigin(origin, request)) return false;
  const fetchSite = String(request.headers.get('Sec-Fetch-Site') || '').toLowerCase();
  if (fetchSite === 'cross-site' && (!origin || !isAllowedOrigin(origin, request))) return false;
  return true;
}

function getClientIpKey(request) {
  if (!request || !request.headers) return 'local';
  const cfIp = request.headers.get('CF-Connecting-IP') || request.headers.get('cf-connecting-ip');
  if (cfIp) return String(cfIp).trim().slice(0, 64);
  const xff = request.headers.get('X-Forwarded-For') || request.headers.get('x-forwarded-for');
  if (xff) return String(xff).split(',')[0].trim().slice(0, 64);
  return 'local';
}

function buildCorsHeaders(request) {
  const origin = request && request.headers ? request.headers.get('Origin') : null;
  const headers = {
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Cache-Control': 'no-store',
    'Vary': 'Origin',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), geolocation=(), payment=(), microphone=(self)'
  };
  if (origin && isAllowedOrigin(origin, request)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Credentials'] = 'true';
  }
  return headers;
}

const MAX_ITEMS_PER_USER = 50;
const FORBIDDEN_JSON_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function utf8ByteLength(str) {
  return new TextEncoder().encode(String(str)).length;
}

function parseJsonSafe(raw) {
  return JSON.parse(raw, (key, value) => (FORBIDDEN_JSON_KEYS.has(key) ? undefined : value));
}

function stripForbiddenKeys(val, depth = 0) {
  if (depth > 20 || val == null || typeof val !== 'object') return val;
  if (Array.isArray(val)) return val.map((item) => stripForbiddenKeys(item, depth + 1));
  const out = {};
  const keys = Object.keys(val);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (FORBIDDEN_JSON_KEYS.has(k)) continue;
    out[k] = stripForbiddenKeys(val[k], depth + 1);
  }
  return out;
}

function jsonResponse(request, payload, status = 200, extraHeaders = null) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...buildCorsHeaders(request),
      ...(extraHeaders || {})
    }
  });
}

function getDb(context) {
  return context && context.env && context.env.DB ? context.env.DB : null;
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
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, maxLen);
  return s || fallback;
}

function normalizeTags(raw) {
  let list = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === 'string') {
    list = raw.split(',');
  }
  const cleaned = [];
  const seen = new Set();
  for (let i = 0; i < list.length && cleaned.length < 8; i++) {
    const t = String(list[i] || '')
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '')
      .slice(0, 24);
    if (t && !seen.has(t)) {
      seen.add(t);
      cleaned.push(t);
    }
  }
  return cleaned.join(',');
}

function safeJsonParse(raw, fallback) {
  if (raw == null || raw === '') return fallback;
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw);
  } catch (_) {
    return fallback;
  }
}

function makeBlueprintPayload(id, name, author, description, w, h, d, buildFn) {
  const palette = [];
  const pMap = {};
  const grid = new Map();

  function idxOf(blockName) {
    if (pMap[blockName] === undefined) {
      pMap[blockName] = palette.length;
      palette.push(blockName);
    }
    return pMap[blockName];
  }

  function set(x, y, z, blockName, meta = 0) {
    if (x < 0 || x >= w || y < 0 || y >= h || z < 0 || z >= d) return;
    const key = `${x},${y},${z}`;
    if (!blockName || blockName === 'AIR') {
      grid.delete(key);
      return;
    }
    const pIdx = idxOf(blockName);
    grid.set(key, meta ? [x, y, z, pIdx, meta & 255] : [x, y, z, pIdx]);
  }

  function fill(x1, y1, z1, x2, y2, z2, blockName, meta = 0) {
    for (let y = y1; y <= y2; y++) {
      for (let z = z1; z <= z2; z++) {
        for (let x = x1; x <= x2; x++) {
          set(x, y, z, blockName, meta);
        }
      }
    }
  }

  buildFn({ set, fill });

  const blocks = Array.from(grid.values()).sort((a, b) => (a[1] - b[1]) || (a[2] - b[2]) || (a[0] - b[0]));
  return {
    version: 1,
    id,
    name,
    author,
    description,
    size: [w, h, d],
    palette,
    blocks
  };
}

function getCuratedSeedItems(baseTime) {
  const bp1 = makeBlueprintPayload(
    'gal_bp_guard_tower',
    'Medieval Guard Tower',
    'OpenVoxel Builders',
    '5x9x5 stone brick fortress tower with battlements, iron bars, ladder shaft, and corner lanterns.',
    5, 9, 5,
    ({ set, fill }) => {
      fill(0, 0, 0, 4, 0, 4, 'COBBLESTONE');
      fill(0, 1, 0, 4, 6, 4, 'STONE_BRICKS');
      fill(1, 1, 1, 3, 6, 3, 'AIR');
      set(2, 1, 4, 'OAK_DOOR_CLOSED', 1);
      set(2, 2, 4, 'OAK_DOOR_CLOSED', 5);
      set(0, 3, 2, 'IRON_BARS');
      set(4, 3, 2, 'IRON_BARS');
      set(2, 3, 0, 'IRON_BARS');
      fill(1, 7, 1, 3, 7, 3, 'OAK_PLANKS');
      fill(2, 1, 1, 2, 7, 1, 'LADDER', 0);
      set(2, 7, 1, 'AIR');
      for (const [x, z] of [[0, 0], [2, 0], [4, 0], [0, 2], [4, 2], [0, 4], [2, 4], [4, 4]]) {
        set(x, 7, z, 'STONE_BRICKS');
      }
      set(0, 8, 0, 'LANTERN');
      set(4, 8, 0, 'LANTERN');
      set(0, 8, 4, 'LANTERN');
      set(4, 8, 4, 'LANTERN');
    }
  );

  const bp2 = makeBlueprintPayload(
    'gal_bp_cyber_pagoda',
    'Neon Cyber Pagoda',
    'VoxelArchitect',
    '7x8x7 futuristic obsidian & cyan-neon pavilion with glowing shroomlight core and purple roof eaves.',
    7, 8, 7,
    ({ set, fill }) => {
      fill(0, 0, 0, 6, 0, 6, 'CONCRETE_BLACK');
      fill(1, 0, 1, 5, 0, 5, 'OBSIDIAN');
      set(3, 0, 3, 'SHROOMLIGHT');
      for (const [x, z] of [[1, 1], [5, 1], [1, 5], [5, 5]]) {
        fill(x, 1, z, x, 5, z, 'CONCRETE_CYAN');
      }
      fill(2, 1, 1, 4, 3, 1, 'GLASS');
      fill(2, 1, 5, 4, 3, 5, 'GLASS');
      fill(1, 1, 2, 1, 3, 4, 'GLASS');
      fill(5, 1, 2, 5, 3, 4, 'GLASS');
      set(3, 1, 5, 'AIR');
      set(3, 2, 5, 'AIR');
      fill(0, 4, 0, 6, 4, 6, 'CONCRETE_PURPLE');
      fill(1, 4, 1, 5, 4, 5, 'CONCRETE_BLACK');
      fill(1, 6, 1, 5, 6, 5, 'CONCRETE_PURPLE');
      fill(2, 6, 2, 4, 6, 4, 'CONCRETE_CYAN');
      set(3, 7, 3, 'GLOWSTONE');
    }
  );

  const bp3 = makeBlueprintPayload(
    'gal_bp_hobbit_burrow',
    'Cozy Hobbit Burrow',
    'ShireCraft',
    '7x5x7 hillside oak burrow topped with lush grass, mossy cobble porch, flowers, and warm interior.',
    7, 5, 7,
    ({ set, fill }) => {
      fill(0, 0, 0, 6, 0, 6, 'OAK_PLANKS');
      fill(0, 1, 0, 6, 3, 6, 'DIRT');
      fill(1, 1, 1, 5, 2, 5, 'AIR');
      fill(0, 3, 0, 6, 3, 6, 'GRASS');
      fill(1, 4, 1, 5, 4, 5, 'GRASS');
      fill(2, 1, 6, 4, 2, 6, 'OAK_LOG');
      set(3, 1, 6, 'OAK_DOOR_CLOSED', 1);
      set(3, 2, 6, 'OAK_DOOR_CLOSED', 5);
      set(1, 2, 6, 'GLASS_PANE');
      set(5, 2, 6, 'GLASS_PANE');
      set(1, 1, 1, 'BED');
      set(5, 1, 1, 'CRAFTING_TABLE');
      set(5, 1, 2, 'FURNACE', 2);
      set(1, 1, 4, 'CHEST', 3);
      set(3, 2, 3, 'LANTERN', 1);
      set(2, 4, 2, 'POPPY');
      set(4, 4, 4, 'DANDELION');
      set(2, 0, 6, 'MOSSY_COBBLE');
      set(4, 0, 6, 'MOSSY_COBBLE');
    }
  );

  const bp4 = makeBlueprintPayload(
    'gal_bp_sky_lighthouse',
    'Sky Lighthouse Beacon',
    'HarborMaster',
    '5x11x5 red-and-white striped coastal lighthouse with glass lantern room and golden beacon spire.',
    5, 11, 5,
    ({ set, fill }) => {
      fill(0, 0, 0, 4, 0, 4, 'STONE_BRICKS');
      for (let y = 1; y <= 6; y++) {
        const stripe = y % 2 === 1 ? 'WOOL_RED' : 'CONCRETE_WHITE';
        fill(1, y, 1, 3, y, 3, stripe);
        set(2, y, 2, 'AIR');
      }
      set(2, 1, 3, 'OAK_DOOR_CLOSED', 1);
      set(2, 2, 3, 'OAK_DOOR_CLOSED', 5);
      fill(2, 1, 1, 2, 7, 1, 'LADDER', 0);
      fill(0, 7, 0, 4, 7, 4, 'STONE_BRICKS');
      fill(1, 8, 1, 3, 9, 3, 'GLASS');
      set(2, 8, 2, 'GLOWSTONE');
      set(2, 9, 2, 'GLOWSTONE');
      fill(1, 10, 1, 3, 10, 3, 'WOOL_RED');
      set(2, 10, 2, 'GOLD_BLOCK');
      set(0, 8, 0, 'LANTERN');
      set(4, 8, 4, 'LANTERN');
    }
  );

  return [
    {
      id: 'seed_bp_guard_tower',
      kind: 'blueprint',
      title: 'Medieval Guard Tower',
      description: '5x9x5 stone brick fortress tower with battlements, iron bars, ladder shaft, and corner lanterns.',
      author_id: 'system_curator',
      author_name: 'OpenVoxel Builders',
      payload_json: JSON.stringify(bp1),
      tags: 'medieval,castle,tower,defense',
      likes: 42,
      downloads: 118,
      created_at: baseTime - 8 * 3600 * 1000
    },
    {
      id: 'seed_bp_cyber_pagoda',
      kind: 'blueprint',
      title: 'Neon Cyber Pagoda',
      description: 'Futuristic obsidian and cyan-neon pavilion with glowing shroomlight core and purple roof eaves.',
      author_id: 'system_curator',
      author_name: 'VoxelArchitect',
      payload_json: JSON.stringify(bp2),
      tags: 'cyber,neon,modern,pagoda',
      likes: 37,
      downloads: 94,
      created_at: baseTime - 7 * 3600 * 1000
    },
    {
      id: 'seed_bp_hobbit_burrow',
      kind: 'blueprint',
      title: 'Cozy Hobbit Burrow',
      description: 'Hillside oak burrow topped with lush grass, wildflowers, bed, crafting table, furnace, and chest.',
      author_id: 'system_curator',
      author_name: 'ShireCraft',
      payload_json: JSON.stringify(bp3),
      tags: 'cozy,nature,starter,house',
      likes: 51,
      downloads: 163,
      created_at: baseTime - 6 * 3600 * 1000
    },
    {
      id: 'seed_bp_sky_lighthouse',
      kind: 'blueprint',
      title: 'Sky Lighthouse Beacon',
      description: 'Red-and-white striped coastal lighthouse with glass lantern deck and golden beacon crown.',
      author_id: 'system_curator',
      author_name: 'HarborMaster',
      payload_json: JSON.stringify(bp4),
      tags: 'coastal,tower,lighthouse,landmark',
      likes: 29,
      downloads: 76,
      created_at: baseTime - 5 * 3600 * 1000
    },
    {
      id: 'seed_skin_diamond_paladin',
      kind: 'skin',
      title: 'Diamond Paladin',
      description: 'Gleaming cerulean plate armor with royal gold trim, crimson plume, and radiant cape.',
      author_id: 'system_curator',
      author_name: 'KnightForge',
      payload_json: JSON.stringify({
        version: 1,
        id: 'diamond_paladin',
        base: 'knight',
        name: 'Diamond Paladin',
        palette: {
          skin: '#d9ad8b',
          hair: '#3b2c20',
          eyes: '#38e8ff',
          shirt: '#22c7e5',
          pants: '#178ea8',
          shoes: '#135f73',
          accent: '#f5c542',
          capeColor: '#c92a2a'
        },
        layers: { hat: 'helm_plume', visor: true, emblem: 'cross_shield', cape: true },
        previewColors: ['#22c7e5', '#f5c542', '#178ea8', '#c92a2a']
      }),
      tags: 'knight,armor,diamond,pvp',
      likes: 64,
      downloads: 210,
      created_at: baseTime - 4 * 3600 * 1000
    },
    {
      id: 'seed_skin_cyber_runner',
      kind: 'skin',
      title: 'Neon Cyber Runner',
      description: 'Matte carbon streetwear laced with glowing magenta and electric cyan holographic circuit lines.',
      author_id: 'system_curator',
      author_name: 'SynthPixel',
      payload_json: JSON.stringify({
        version: 1,
        id: 'cyber_runner',
        base: 'steve',
        name: 'Neon Cyber Runner',
        palette: {
          skin: '#c89676',
          hair: '#151821',
          eyes: '#00f5d4',
          shirt: '#1d2233',
          pants: '#121520',
          shoes: '#ff2e93',
          accent: '#00f5d4',
          capeColor: '#7b2cbf'
        },
        layers: { hat: 'visor_goggles', visor: true, emblem: 'circuit', cape: false },
        previewColors: ['#1d2233', '#00f5d4', '#ff2e93', '#7b2cbf']
      }),
      tags: 'cyberpunk,neon,futuristic,stylish',
      likes: 58,
      downloads: 185,
      created_at: baseTime - 3 * 3600 * 1000
    },
    {
      id: 'seed_skin_forest_ranger',
      kind: 'skin',
      title: 'Emerald Forest Ranger',
      description: 'Moss-green hooded cloak with leather quiver straps and golden leaf clasp for survival scouts.',
      author_id: 'system_curator',
      author_name: 'SylvanScout',
      payload_json: JSON.stringify({
        version: 1,
        id: 'forest_ranger',
        base: 'explorer',
        name: 'Emerald Forest Ranger',
        palette: {
          skin: '#e0b38d',
          hair: '#6b3e26',
          eyes: '#2ecc71',
          shirt: '#2d6a4f',
          pants: '#4a3525',
          shoes: '#2b1d14',
          accent: '#95d5b2',
          capeColor: '#1b4332'
        },
        layers: { hat: 'ranger_hood', visor: false, emblem: 'leaf', cape: true },
        previewColors: ['#2d6a4f', '#95d5b2', '#4a3525', '#1b4332']
      }),
      tags: 'nature,ranger,survival,emerald',
      likes: 47,
      downloads: 142,
      created_at: baseTime - 2 * 3600 * 1000
    },
    {
      id: 'seed_skin_void_mage',
      kind: 'skin',
      title: 'Obsidian Void Mage',
      description: 'End-touched obsidian robes woven with glowing amethyst runes and starry violet hood.',
      author_id: 'system_curator',
      author_name: 'EnderScribe',
      payload_json: JSON.stringify({
        version: 1,
        id: 'void_mage',
        base: 'alex',
        name: 'Obsidian Void Mage',
        palette: {
          skin: '#c4b8d6',
          hair: '#1c102b',
          eyes: '#d946ef',
          shirt: '#241438',
          pants: '#160b24',
          shoes: '#0c0614',
          accent: '#c084fc',
          capeColor: '#581c87'
        },
        layers: { hat: 'arcane_hood', visor: false, emblem: 'ender_eye', cape: true },
        previewColors: ['#241438', '#c084fc', '#d946ef', '#581c87']
      }),
      tags: 'magic,void,end,dark',
      likes: 53,
      downloads: 169,
      created_at: baseTime - 1 * 3600 * 1000
    }
  ];
}

async function ensureSchema(db) {
  if (initializedDbs.has(db)) return;

  await db.prepare(
    `CREATE TABLE IF NOT EXISTS ov_gallery (
      id VARCHAR(64) NOT NULL,
      kind VARCHAR(16) NOT NULL,
      title VARCHAR(80) NOT NULL,
      description VARCHAR(280) NOT NULL DEFAULT '',
      author_id VARCHAR(64) NOT NULL DEFAULT '',
      author_name VARCHAR(48) NOT NULL DEFAULT 'Anonymous',
      payload_json LONGTEXT NOT NULL,
      tags VARCHAR(256) NOT NULL DEFAULT '',
      likes INT NOT NULL DEFAULT 0,
      downloads INT NOT NULL DEFAULT 0,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (id),
      INDEX idx_ov_gallery_author (author_id),
      INDEX idx_ov_gallery_kind_likes (kind, likes),
      INDEX idx_ov_gallery_kind_created (kind, created_at)
    )`
  ).run();

  await db.prepare(
    `CREATE TABLE IF NOT EXISTS ov_gallery_likes (
      item_id VARCHAR(64) NOT NULL,
      actor_key VARCHAR(96) NOT NULL,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (item_id, actor_key),
      INDEX idx_ov_gallery_likes_actor (actor_key)
    )`
  ).run();

  initializedDbs.add(db);
}

async function seedIfEmpty(db, now) {
  const countRow = await db.prepare('SELECT COUNT(*) AS cnt FROM ov_gallery').first();
  const count = countRow ? Number(countRow.cnt || countRow['COUNT(*)'] || 0) : 0;
  if (count > 0) return false;

  const seeds = getCuratedSeedItems(now);
  for (const item of seeds) {
    await db.prepare(
      `INSERT INTO ov_gallery (
        id, kind, title, description, author_id, author_name, payload_json, tags, likes, downloads, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE title = VALUES(title)`
    ).bind(
      item.id,
      item.kind,
      item.title,
      item.description,
      item.author_id,
      item.author_name,
      item.payload_json,
      item.tags,
      item.likes,
      item.downloads,
      item.created_at
    ).run();
  }
  return true;
}

async function tryResolveUser(request, db, now) {
  const rawToken = extractSessionToken(request);
  if (!rawToken) return null;
  try {
    const tokenHash = await sha256Hex(rawToken);
    const sess = await db.prepare(
      'SELECT user_id, expires_at FROM ov_sessions WHERE token_hash = ?'
    ).bind(tokenHash).first();
    if (!sess) return null;
    if (Number(sess.expires_at) <= now) {
      await db.prepare('DELETE FROM ov_sessions WHERE token_hash = ?').bind(tokenHash).run();
      return null;
    }
    const user = await db.prepare(
      'SELECT id, username FROM ov_users WHERE id = ?'
    ).bind(sess.user_id).first();
    return user || null;
  } catch (_) {
    return null;
  }
}

function serializeGalleryRow(row, includePayload = true) {
  const out = {
    id: row.id,
    kind: row.kind,
    title: row.title,
    description: row.description || '',
    authorId: row.author_id || '',
    authorName: row.author_name || 'Anonymous',
    tags: typeof row.tags === 'string' && row.tags ? row.tags.split(',').filter(Boolean) : [],
    likes: Number(row.likes) || 0,
    downloads: Number(row.downloads) || 0,
    createdAt: Number(row.created_at) || 0
  };
  if (includePayload) {
    out.payload = safeJsonParse(row.payload_json, null);
  }
  return out;
}

function validatePayload(kind, rawPayload) {
  let obj = rawPayload;
  if (typeof obj === 'string') {
    obj = parseJsonSafe(obj);
  } else if (obj && typeof obj === 'object') {
    obj = stripForbiddenKeys(obj);
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    throw new Error('payload must be a JSON object');
  }
  const serialized = JSON.stringify(obj);
  if (utf8ByteLength(serialized) > MAX_PAYLOAD_BYTES) {
    throw new Error('payload exceeds 256 KB limit');
  }
  if (kind === 'blueprint') {
    if (!Array.isArray(obj.size) || obj.size.length !== 3 || !Array.isArray(obj.palette) || !Array.isArray(obj.blocks)) {
      throw new Error('Blueprint payload must include size [w,h,d], palette, and blocks arrays');
    }
    const [w, h, d] = obj.size;
    if (
      typeof w !== 'number' || !Number.isInteger(w) || w < 1 || w > 128 ||
      typeof h !== 'number' || !Number.isInteger(h) || h < 1 || h > 128 ||
      typeof d !== 'number' || !Number.isInteger(d) || d < 1 || d > 128
    ) {
      throw new Error('Blueprint size must contain 3 positive integers between 1 and 128');
    }
    if (obj.palette.length > 256) {
      throw new Error('Blueprint palette exceeds 256 entries');
    }
    for (let i = 0; i < obj.palette.length; i++) {
      if (typeof obj.palette[i] !== 'string' || !obj.palette[i].trim() || obj.palette[i].length > 64) {
        throw new Error('Blueprint palette entries must be non-empty strings (max 64 chars)');
      }
    }
    if (obj.blocks.length > 16384) {
      throw new Error('Blueprint blocks exceeds 16384 entries');
    }
    for (let i = 0; i < obj.blocks.length; i++) {
      const b = obj.blocks[i];
      if (!Array.isArray(b) || (b.length !== 4 && b.length !== 5)) {
        throw new Error('Blueprint block tuples must have 4 or 5 integers');
      }
      if (
        !Number.isInteger(b[0]) || b[0] < 0 || b[0] >= w ||
        !Number.isInteger(b[1]) || b[1] < 0 || b[1] >= h ||
        !Number.isInteger(b[2]) || b[2] < 0 || b[2] >= d ||
        !Number.isInteger(b[3]) || b[3] < 0 || b[3] >= obj.palette.length ||
        (b.length === 5 && (!Number.isInteger(b[4]) || b[4] < 0 || b[4] > 255))
      ) {
        throw new Error('Blueprint block entry is out of bounds');
      }
    }
  } else if (kind === 'skin') {
    if (obj.previewColors !== undefined) {
      if (!Array.isArray(obj.previewColors) || obj.previewColors.length > 8) {
        throw new Error('Skin previewColors must be an array of at most 8 hex colors');
      }
      for (let i = 0; i < obj.previewColors.length; i++) {
        if (typeof obj.previewColors[i] !== 'string' || !HEX_COLOR_RE.test(obj.previewColors[i].trim())) {
          throw new Error('Skin previewColors entries must be valid #RGB or #RRGGBB hex colors');
        }
      }
    }
    if (obj.pixelsDataUrl !== undefined && obj.pixelsDataUrl !== null && obj.pixelsDataUrl !== '') {
      if (typeof obj.pixelsDataUrl !== 'string' || utf8ByteLength(obj.pixelsDataUrl) > 65536 || !RASTER_DATA_URL_RE.test(obj.pixelsDataUrl)) {
        throw new Error('Skin pixelsDataUrl must be a valid base64 PNG/JPEG/WebP data URL under 64 KB');
      }
    }
    if (/(?:javascript|vbscript):|data:\s*(?:text\/html|image\/svg\+xml|application\/|text\/javascript)/i.test(serialized)) {
      throw new Error('Skin payload contains forbidden URI scheme');
    }
  }
  return serialized;
}

export async function OPTIONS(request) {
  return new Response(null, { status: 204, headers: buildCorsHeaders(request) });
}

export async function GET(request, context) {
  const db = getDb(context);
  const now = Date.now();
  if (!db) {
    return jsonResponse(request, { ok: false, error: 'Database binding (env.DB) is unavailable' }, 503);
  }

  let url;
  try {
    url = new URL(request.url);
  } catch (_) {
    return jsonResponse(request, { ok: false, error: 'Invalid request URL' }, 400);
  }

  try {
    await ensureSchema(db);
    await seedIfEmpty(db, now);

    const id = cleanText(url.searchParams.get('id'), 64, '');
    if (id) {
      const row = await db.prepare(
        `SELECT id, kind, title, description, author_id, author_name, payload_json, tags, likes, downloads, created_at
         FROM ov_gallery WHERE id = ?`
      ).bind(id).first();
      if (!row) {
        return jsonResponse(request, { ok: false, error: 'Gallery item not found' }, 404);
      }
      return jsonResponse(request, { ok: true, item: serializeGalleryRow(row, true), serverTime: now }, 200);
    }

    const kindRaw = cleanText(url.searchParams.get('kind'), 16, '').toLowerCase();
    const kind = VALID_KINDS.has(kindRaw) ? kindRaw : '';
    const sortRaw = cleanText(url.searchParams.get('sort'), 16, 'popular').toLowerCase();
    const sort = sortRaw === 'newest' ? 'newest' : 'popular';
    const q = cleanText(url.searchParams.get('q'), 80, '').toLowerCase();
    const limitRaw = Number(url.searchParams.get('limit') || 24);
    const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(48, Math.floor(limitRaw))) : 24;
    const offsetRaw = Number(url.searchParams.get('offset') || 0);
    const offset = Number.isFinite(offsetRaw) ? Math.max(0, Math.min(1000, Math.floor(offsetRaw))) : 0;
    const metadataOnly = url.searchParams.get('metadataOnly') === '1'
      || url.searchParams.get('fields') === 'meta';

    const selectCols = metadataOnly
      ? 'id, kind, title, description, author_id, author_name, tags, likes, downloads, created_at'
      : 'id, kind, title, description, author_id, author_name, payload_json, tags, likes, downloads, created_at';

    const orderBy = sort === 'newest'
      ? 'created_at DESC'
      : 'likes DESC, downloads DESC, created_at DESC';

    let res;
    if (kind) {
      res = await db.prepare(
        `SELECT ${selectCols}
         FROM ov_gallery
         WHERE kind = ?
         ORDER BY ${orderBy}
         LIMIT 100`
      ).bind(kind).all();
    } else {
      res = await db.prepare(
        `SELECT ${selectCols}
         FROM ov_gallery
         ORDER BY ${orderBy}
         LIMIT 100`
      ).all();
    }

    const rows = Array.isArray(res && res.results) ? res.results : (Array.isArray(res) ? res : []);
    let items = rows.map((row) => serializeGalleryRow(row, !metadataOnly));

    if (q) {
      items = items.filter((it) => {
        const hay = `${it.title} ${it.description} ${it.authorName} ${it.tags.join(' ')}`.toLowerCase();
        return hay.includes(q);
      });
    }

    const total = items.length;
    items = items.slice(offset, offset + limit);

    return jsonResponse(request, {
      ok: true,
      kind: kind || 'all',
      sort,
      query: q,
      items,
      count: items.length,
      total,
      offset,
      hasMore: offset + items.length < total,
      serverTime: now
    }, 200);
  } catch (err) {
    console.error('[api/gallery GET]', err && err.message ? err.message : err);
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
    return jsonResponse(request, { ok: false, error: 'Database binding (env.DB) is unavailable' }, 503);
  }

  const cl = request && request.headers ? Number(request.headers.get('Content-Length') || 0) : 0;
  if (Number.isFinite(cl) && cl > MAX_BODY_BYTES) {
    return jsonResponse(request, { ok: false, error: 'Request payload too large' }, 413);
  }

  let body;
  try {
    const text = await request.text();
    const byteLen = typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(text || '').length : (text || '').length;
    if (byteLen > MAX_BODY_BYTES) {
      return jsonResponse(request, { ok: false, error: 'Request payload too large' }, 413);
    }
    body = text && text.trim()
      ? JSON.parse(text, (k, v) => (k === '__proto__' || k === 'constructor' || k === 'prototype' ? undefined : v))
      : {};
  } catch (_) {
    return jsonResponse(request, { ok: false, error: 'Invalid JSON request body' }, 400);
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return jsonResponse(request, { ok: false, error: 'Request body must be a JSON object' }, 400);
  }

  const action = cleanText(body.action, 24, 'publish').toLowerCase();

  try {
    await ensureSchema(db);
    await seedIfEmpty(db, now);

    if (action === 'publish') {
      const user = await tryResolveUser(request, db, now);
      if (!user) {
        return jsonResponse(request, { ok: false, error: 'Authentication required to publish to Community Gallery' }, 401);
      }

      const kind = cleanText(body.kind, 16, '').toLowerCase();
      if (!VALID_KINDS.has(kind)) {
        return jsonResponse(request, { ok: false, error: 'kind must be "skin" or "blueprint"' }, 400);
      }

      const title = cleanText(body.title, 80, '');
      if (title.length < 2) {
        return jsonResponse(request, { ok: false, error: 'title must be at least 2 characters' }, 400);
      }

      let payloadJson;
      try {
        payloadJson = validatePayload(kind, body.payload !== undefined ? body.payload : body.payload_json);
      } catch (valErr) {
        return jsonResponse(request, { ok: false, error: valErr.message }, 400);
      }

      const authorId = user.id;
      const authorName = user.username;
      const authoredRow = await db.prepare(
        'SELECT COUNT(*) AS cnt FROM ov_gallery WHERE author_id = ?'
      ).bind(authorId).first();
      const authoredCount = authoredRow ? Number(authoredRow.cnt || authoredRow['COUNT(*)'] || 0) : 0;
      if (authoredCount >= MAX_ITEMS_PER_USER) {
        return jsonResponse(request, {
          ok: false,
          code: 'QUOTA_EXCEEDED',
          error: `Maximum ${MAX_ITEMS_PER_USER} gallery submissions per account reached`
        }, 403);
      }

      const description = cleanText(body.description, 280, '');
      const tags = normalizeTags(body.tags);
      const id = `gal_${kind === 'skin' ? 'sk' : 'bp'}_${randomHex(8)}`;

      await db.prepare(
        `INSERT INTO ov_gallery (
          id, kind, title, description, author_id, author_name, payload_json, tags, likes, downloads, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?)`
      ).bind(
        id,
        kind,
        title,
        description,
        authorId,
        authorName,
        payloadJson,
        tags,
        now
      ).run();

      const item = serializeGalleryRow({
        id,
        kind,
        title,
        description,
        author_id: authorId,
        author_name: authorName,
        payload_json: payloadJson,
        tags,
        likes: 0,
        downloads: 0,
        created_at: now
      });

      return jsonResponse(request, {
        ok: true,
        action: 'publish',
        item,
        serverTime: now
      }, 201);
    }

    if (action === 'like' || action === 'download') {
      const id = cleanText(body.id, 64, '');
      if (!id) {
        return jsonResponse(request, { ok: false, error: 'Item id is required' }, 400);
      }

      const existing = await db.prepare(
        `SELECT id, kind, title, description, author_id, author_name, payload_json, tags, likes, downloads, created_at
         FROM ov_gallery WHERE id = ?`
      ).bind(id).first();

      if (!existing) {
        return jsonResponse(request, { ok: false, error: 'Gallery item not found' }, 404);
      }

      const user = await tryResolveUser(request, db, now);
      const actorKey = user ? `u:${user.id}` : `ip:${getClientIpKey(request)}`;
      let alreadyLiked = false;

      if (action === 'like') {
        const prevLike = await db.prepare(
          'SELECT item_id FROM ov_gallery_likes WHERE item_id = ? AND actor_key = ?'
        ).bind(id, actorKey).first();
        if (prevLike) {
          alreadyLiked = true;
        } else {
          let inserted = true;
          try {
            await db.prepare(
              'INSERT INTO ov_gallery_likes (item_id, actor_key, created_at) VALUES (?, ?, ?)'
            ).bind(id, actorKey, now).run();
          } catch (likeErr) {
            const msg = String(likeErr && likeErr.message ? likeErr.message : '');
            if (/duplicate|unique/i.test(msg)) {
              inserted = false;
              alreadyLiked = true;
            } else {
              throw likeErr;
            }
          }
          if (inserted) {
            await db.prepare('UPDATE ov_gallery SET likes = likes + 1 WHERE id = ?').bind(id).run();
            existing.likes = (Number(existing.likes) || 0) + 1;
          }
        }
      } else {
        if (downloadBuckets.size > MAX_DOWNLOAD_BUCKETS) {
          for (const [k, ts] of downloadBuckets.entries()) {
            if (now - ts >= DOWNLOAD_COOLDOWN_MS) downloadBuckets.delete(k);
          }
          if (downloadBuckets.size > MAX_DOWNLOAD_BUCKETS) {
            const firstKey = downloadBuckets.keys().next().value;
            if (firstKey !== undefined) downloadBuckets.delete(firstKey);
          }
        }
        const dlKey = `${id}:${actorKey}`;
        const lastDl = downloadBuckets.get(dlKey) || 0;
        if (now - lastDl >= DOWNLOAD_COOLDOWN_MS) {
          downloadBuckets.set(dlKey, now);
          await db.prepare('UPDATE ov_gallery SET downloads = downloads + 1 WHERE id = ?').bind(id).run();
          existing.downloads = (Number(existing.downloads) || 0) + 1;
        }
      }

      const item = serializeGalleryRow(existing);
      return jsonResponse(request, {
        ok: true,
        action,
        id,
        alreadyLiked,
        likes: item.likes,
        downloads: item.downloads,
        item,
        serverTime: now
      }, 200);
    }

    return jsonResponse(request, { ok: false, error: `Unsupported gallery action: ${action}` }, 400);
  } catch (err) {
    console.error('[api/gallery POST]', err && err.message ? err.message : err);
    return jsonResponse(request, {
      ok: false,
      error: 'Internal server error'
    }, 500);
  }
}

export async function PUT(request) {
  return jsonResponse(request, { ok: false, error: 'Use POST /api/gallery to publish, like, or download items' }, 405, {
    Allow: 'GET, POST, DELETE, OPTIONS'
  });
}

export async function DELETE(request, context) {
  if (!validateCsrfOrigin(request)) {
    return jsonResponse(request, { ok: false, error: 'Cross-origin request rejected' }, 403);
  }
  const db = getDb(context);
  const now = Date.now();
  if (!db) {
    return jsonResponse(request, { ok: false, error: 'Database binding (env.DB) is unavailable' }, 503);
  }

  let url;
  try {
    url = new URL(request.url);
  } catch (_) {
    return jsonResponse(request, { ok: false, error: 'Invalid request URL' }, 400);
  }

  try {
    await ensureSchema(db);
    const user = await tryResolveUser(request, db, now);
    if (!user) {
      return jsonResponse(request, { ok: false, error: 'Authentication required to delete gallery items' }, 401);
    }

    let id = cleanText(url.searchParams.get('id'), 64, '');
    if (!id) {
      try {
        const text = await request.text();
        if (text && utf8ByteLength(text) <= 4096 && text.trim()) {
          const parsed = parseJsonSafe(text);
          if (parsed && typeof parsed === 'object' && parsed.id) id = cleanText(parsed.id, 64, '');
        }
      } catch (_) {}
    }

    if (!id) {
      return jsonResponse(request, { ok: false, error: 'Item id is required' }, 400);
    }

    const existing = await db.prepare('SELECT id, author_id FROM ov_gallery WHERE id = ?').bind(id).first();
    if (!existing) {
      return jsonResponse(request, { ok: false, error: 'Gallery item not found' }, 404);
    }
    if (existing.author_id !== user.id) {
      return jsonResponse(request, { ok: false, error: 'You can only delete your own gallery submissions' }, 403);
    }

    try {
      await db.prepare('DELETE FROM ov_gallery_likes WHERE item_id = ?').bind(id).run();
    } catch (_) {}
    await db.prepare('DELETE FROM ov_gallery WHERE id = ? AND author_id = ?').bind(id, user.id).run();
    return jsonResponse(request, { ok: true, deleted: true, id, serverTime: now }, 200);
  } catch (err) {
    console.error('[api/gallery DELETE]', err && err.message ? err.message : err);
    return jsonResponse(request, {
      ok: false,
      error: 'Internal server error'
    }, 500);
  }
}
