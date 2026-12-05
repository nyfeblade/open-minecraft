// Spacefast Function: /api/packs
// Resource Pack & Schematic Registry backed by env.DB (MySQL) + env.STORAGE (private object storage with DB fallback).

const SESSION_COOKIE_NAME = 'ov_session';
const MAX_PACKS_PER_USER = 20;
const MAX_PAYLOAD_BYTES = Math.floor(4.5 * 1024 * 1024); // 4.5 MiB validated JSON payload cap
const MAX_BODY_BYTES = 5 * 1024 * 1024; // 5 MiB outer request cap
const MAX_TILES_PER_PACK = 128;
const MAX_PNG_DATA_URI_LEN = 16384; // 16 KB cap per 16x16 PNG data URI
const MAX_SCHEMATIC_AXIS = 64;
const MAX_SCHEMATIC_VOXELS = 65536;
const MAX_SCHEMATIC_PALETTE = 256;
const MAX_PREVIEW_COLORS = 16;

const VALID_KINDS = new Set(['resource_pack', 'schematic']);
const VALID_SORTS = new Set(['newest', 'popular', 'downloads']);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const PREVIEW_HEX_RE = /^#[0-9a-fA-F]{3,8}$/;
const STRICT_PIXEL_HEX_RE = /^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$/;
const PNG_DATA_URI_RE = /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/;
const VERSION_RE = /^[0-9A-Za-z][0-9A-Za-z._-]{0,23}$/;
const PACK_ID_RE = /^[A-Za-z0-9_-]{3,64}$/;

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

// Complete OpenVoxel MC.TEX tile key registry (matches src/registry.js indices 0..241)
const VALID_TILE_KEYS = new Set([
  'GRASS_TOP', 'GRASS_SIDE', 'DIRT', 'STONE', 'COBBLESTONE', 'SAND',
  'SANDSTONE_TOP', 'SANDSTONE_SIDE', 'GRAVEL', 'CLAY', 'SNOW', 'ICE',
  'BEDROCK', 'WATER', 'LAVA', 'OAK_LOG_SIDE', 'OAK_LOG_TOP', 'OAK_PLANKS',
  'OAK_LEAVES', 'BIRCH_LOG_SIDE', 'BIRCH_LOG_TOP', 'BIRCH_PLANKS', 'BIRCH_LEAVES',
  'SPRUCE_LOG_SIDE', 'SPRUCE_LOG_TOP', 'SPRUCE_PLANKS', 'SPRUCE_LEAVES',
  'COAL_ORE', 'IRON_ORE', 'GOLD_ORE', 'DIAMOND_ORE', 'REDSTONE_ORE',
  'CRAFTING_TOP', 'CRAFTING_SIDE', 'FURNACE_FRONT', 'FURNACE_LIT_FRONT',
  'FURNACE_SIDE', 'FURNACE_TOP', 'CHEST_FRONT', 'CHEST_SIDE', 'CHEST_TOP',
  'TORCH', 'GLASS', 'BRICKS', 'TNT_TOP', 'TNT_SIDE', 'TNT_BOTTOM',
  'CACTUS_TOP', 'CACTUS_SIDE', 'TALL_GRASS', 'POPPY', 'DANDELION',
  'SUGAR_CANE', 'LADDER', 'WOOL', 'CRACK_0', 'CRACK_1', 'CRACK_2', 'CRACK_3',
  'CRACK_4', 'CRACK_5', 'CRACK_6', 'CRACK_7', 'WHITE', 'OBSIDIAN',
  'NETHERRACK', 'GLOWSTONE', 'PORTAL', 'OAK_DOOR', 'BED_TOP', 'BED_SIDE',
  'MOSSY_COBBLE', 'FIRE', 'OAK_FENCE', 'BOOKSHELF_SIDE', 'LAPIS_ORE',
  'EMERALD_ORE', 'END_STONE', 'END_PORTAL_FRAME_TOP', 'END_PORTAL_FRAME_SIDE',
  'END_PORTAL_EYE', 'END_PORTAL_STARFIELD', 'ENCHANTING_TOP', 'ENCHANTING_SIDE',
  'ENCHANTING_BOTTOM', 'FARMLAND_DRY', 'FARMLAND_WET', 'WHEAT_0', 'WHEAT_1',
  'WHEAT_2', 'WHEAT_3', 'REDSTONE_WIRE_DOT', 'REDSTONE_WIRE_LINE',
  'REDSTONE_TORCH_ON', 'REDSTONE_TORCH_OFF', 'LEVER_BASE', 'REDSTONE_LAMP_OFF',
  'REDSTONE_LAMP_ON', 'DRAGON_EGG', 'GRASS_TOP_GRAY', 'GRASS_SIDE_OVERLAY',
  'LEAVES_OAK_GRAY', 'CHEST_LATCH', 'ANVIL_TOP', 'ANVIL_SIDE', 'BREWING_BASE',
  'BREWING_STAND', 'NETHER_BRICK', 'NETHER_WART_0', 'NETHER_WART_1',
  'NETHER_WART_2', 'NETHER_WART_3', 'SOUL_SAND', 'STONE_BRICKS',
  'STONE_BRICKS_MOSSY', 'STONE_BRICKS_CRACKED', 'STONE_BRICKS_CHISELED',
  'IRON_BARS', 'WITHER_SKULL_FRONT', 'WITHER_SKULL_SIDE', 'RAIL_STRAIGHT',
  'RAIL_CURVED', 'POWERED_RAIL_OFF', 'POWERED_RAIL_ON', 'PISTON_TOP',
  'PISTON_TOP_STICKY', 'PISTON_SIDE', 'PISTON_BOTTOM', 'PISTON_INNER',
  'REPEATER_OFF', 'REPEATER_ON', 'ENDER_CHEST_FRONT', 'ENDER_CHEST_SIDE',
  'ENDER_CHEST_TOP', 'JUKEBOX_TOP', 'JUKEBOX_SIDE', 'NOTE_BLOCK',
  'LANTERN_SIDE', 'LANTERN_TOP', 'CAMPFIRE_LOG', 'CAMPFIRE_FIRE',
  'CAMPFIRE_ASH', 'OAK_TRAPDOOR', 'OAK_SIGN', 'LILY_PAD', 'BAMBOO_STALK',
  'BAMBOO_LEAVES', 'SOUL_FIRE', 'JUNGLE_LOG_SIDE', 'JUNGLE_LOG_TOP',
  'JUNGLE_PLANKS', 'JUNGLE_LEAVES_GRAY', 'MELON_SIDE', 'MELON_TOP',
  'ACACIA_LOG_SIDE', 'ACACIA_LOG_TOP', 'ACACIA_PLANKS', 'ACACIA_LEAVES_GRAY',
  'TERRACOTTA_0', 'TERRACOTTA_1', 'TERRACOTTA_2', 'TERRACOTTA_3',
  'TERRACOTTA_4', 'TERRACOTTA_5', 'TERRACOTTA_6', 'TERRACOTTA_7', 'RED_SAND',
  'CHERRY_LOG_SIDE', 'CHERRY_LOG_TOP', 'CHERRY_PLANKS', 'CHERRY_LEAVES',
  'CRIMSON_NYLIUM_TOP', 'CRIMSON_NYLIUM_SIDE', 'CRIMSON_STEM_SIDE',
  'CRIMSON_STEM_TOP', 'CRIMSON_PLANKS', 'CRIMSON_WART_BLOCK', 'SHROOMLIGHT',
  'WARPED_NYLIUM_TOP', 'WARPED_NYLIUM_SIDE', 'WARPED_STEM_SIDE',
  'WARPED_STEM_TOP', 'WARPED_PLANKS', 'WARPED_WART_BLOCK', 'BASALT_SIDE',
  'BASALT_TOP', 'WOOL_RED', 'WOOL_BLUE', 'WOOL_GREEN', 'WOOL_YELLOW',
  'WOOL_BLACK', 'WOOL_PURPLE', 'WOOL_CYAN', 'CONCRETE_WHITE', 'CONCRETE_RED',
  'CONCRETE_BLUE', 'CONCRETE_GREEN', 'CONCRETE_YELLOW', 'CONCRETE_BLACK',
  'CONCRETE_PURPLE', 'CONCRETE_CYAN', 'GOLD_BLOCK', 'IRON_BLOCK',
  'DIAMOND_BLOCK', 'EMERALD_BLOCK', 'BELL', 'HAY_BALE_TOP', 'HAY_BALE_SIDE',
  'PATH_TOP', 'PATH_SIDE', 'DEEPSLATE_TOP', 'DEEPSLATE_SIDE',
  'DEEPSLATE_DIAMOND_ORE', 'DEEPSLATE_EMERALD_ORE', 'MOSS_BLOCK',
  'GLOW_BERRIES_VINE', 'DRIPLEAF', 'SPORE_BLOSSOM', 'SMOOTH_BASALT', 'CALCITE',
  'AMETHYST_BLOCK', 'AMETHYST_CLUSTER', 'SCULK', 'SCULK_VEIN',
  'SCULK_SENSOR_TOP', 'SCULK_SENSOR_SIDE', 'SCULK_SHRIEKER_TOP',
  'SCULK_SHRIEKER_SIDE', 'REINFORCED_DEEPSLATE_TOP', 'REINFORCED_DEEPSLATE_SIDE',
  'SCULK_CATALYST_TOP', 'SCULK_CATALYST_SIDE', 'HOPPER_TOP', 'HOPPER_SIDE',
  'OBSERVER_FRONT', 'OBSERVER_BACK', 'OBSERVER_SIDE', 'OBSERVER_TOP',
  'DISPENSER_FRONT', 'DROPPER_FRONT', 'COMPARATOR_TOP', 'COMPARATOR_SIDE'
]);

// Complete OpenVoxel MC.BLOCKS registry (matches src/registry.js)
const VALID_BLOCKS = Object.freeze({
  AIR: 0, GRASS: 1, DIRT: 2, STONE: 3, COBBLESTONE: 4, SAND: 5, SANDSTONE: 6,
  GRAVEL: 7, CLAY: 8, SNOW: 9, ICE: 10, BEDROCK: 11, WATER: 12, LAVA: 13,
  OAK_LOG: 14, OAK_PLANKS: 15, OAK_LEAVES: 16, BIRCH_LOG: 17, BIRCH_PLANKS: 18,
  BIRCH_LEAVES: 19, SPRUCE_LOG: 20, SPRUCE_PLANKS: 21, SPRUCE_LEAVES: 22,
  COAL_ORE: 23, IRON_ORE: 24, GOLD_ORE: 25, DIAMOND_ORE: 26, REDSTONE_ORE: 27,
  CRAFTING_TABLE: 28, FURNACE: 29, FURNACE_LIT: 30, CHEST: 31, TORCH: 32,
  GLASS: 33, BRICKS: 34, TNT: 35, CACTUS: 36, TALL_GRASS: 37, POPPY: 38,
  DANDELION: 39, SUGAR_CANE: 40, LADDER: 41, WOOL: 42, OBSIDIAN: 43,
  NETHERRACK: 44, GLOWSTONE: 45, PORTAL: 46, OAK_DOOR_CLOSED: 47,
  OAK_DOOR_OPEN: 48, OAK_FENCE: 49, OAK_SLAB: 50, COBBLE_SLAB: 51, BED: 52,
  MOSSY_COBBLE: 53, FIRE: 54, OAK_STAIRS: 55, COBBLE_STAIRS: 56, BOOKSHELF: 57,
  LAPIS_ORE: 58, EMERALD_ORE: 59, END_STONE: 60, END_PORTAL_FRAME: 61,
  END_PORTAL: 62, ENCHANTING_TABLE: 63, FARMLAND: 64, WHEAT: 65,
  REDSTONE_WIRE: 66, REDSTONE_TORCH: 67, LEVER: 68, STONE_BUTTON: 69,
  PRESSURE_PLATE: 70, REDSTONE_LAMP: 71, REDSTONE_LAMP_LIT: 72, DRAGON_EGG: 73,
  ANVIL: 74, BREWING_STAND: 75, NETHER_BRICK: 76, NETHER_WART: 77, SOUL_SAND: 78,
  STONE_BRICKS: 79, IRON_BARS: 80, WITHER_SKULL_BLOCK: 81, RAIL: 82,
  POWERED_RAIL: 83, PISTON: 84, STICKY_PISTON: 85, PISTON_HEAD: 86,
  REPEATER: 87, ENDER_CHEST: 88, JUKEBOX: 89, NOTE_BLOCK: 90, LANTERN: 91,
  CAMPFIRE: 92, OAK_TRAPDOOR: 93, OAK_SIGN: 94, GLASS_PANE: 95, CARPET: 96,
  LILY_PAD: 97, BAMBOO: 98, SOUL_FIRE: 99,
  SCULK_SENSOR: 107, SCULK_SHRIEKER: 108, REINFORCED_DEEPSLATE: 109,
  HOPPER: 126, OBSERVER: 127, DISPENSER: 128, DROPPER: 129, COMPARATOR: 164,
  SCULK_CATALYST: 189,
  JUNGLE_LOG: 190, JUNGLE_PLANKS: 191, JUNGLE_LEAVES: 192, MELON: 193,
  ACACIA_LOG: 194, ACACIA_PLANKS: 195, ACACIA_LEAVES: 196, TERRACOTTA: 197,
  RED_SAND: 198, CHERRY_LOG: 199, CHERRY_PLANKS: 200, CHERRY_LEAVES: 201,
  CRIMSON_NYLIUM: 202, CRIMSON_STEM: 203, CRIMSON_PLANKS: 204,
  CRIMSON_WART_BLOCK: 205, SHROOMLIGHT: 206, WARPED_NYLIUM: 207,
  WARPED_STEM: 208, WARPED_PLANKS: 209, WARPED_WART_BLOCK: 210, BASALT: 211,
  WOOL_RED: 212, WOOL_BLUE: 213, WOOL_GREEN: 214, WOOL_YELLOW: 215,
  WOOL_BLACK: 216, WOOL_PURPLE: 217, WOOL_CYAN: 218, CONCRETE_WHITE: 219,
  CONCRETE_RED: 220, CONCRETE_BLUE: 221, CONCRETE_GREEN: 222,
  CONCRETE_YELLOW: 223, CONCRETE_BLACK: 224, CONCRETE_PURPLE: 225,
  CONCRETE_CYAN: 226, GOLD_BLOCK: 227, IRON_BLOCK: 228, DIAMOND_BLOCK: 229,
  NETHER_BRICK_FENCE: 230, CARPET_RED: 231, CARPET_BLUE: 232,
  CARPET_GREEN: 233, CARPET_YELLOW: 234, CARPET_BLACK: 235, CARPET_PURPLE: 236,
  CARPET_CYAN: 237, EMERALD_BLOCK: 238, BELL: 239, HAY_BALE: 240,
  PATH_BLOCK: 241, DEEPSLATE: 242, DEEPSLATE_DIAMOND_ORE: 243,
  DEEPSLATE_EMERALD_ORE: 244, MOSS_BLOCK: 245, GLOW_BERRIES_VINE: 246,
  DRIPLEAF: 247, SPORE_BLOSSOM: 248, SMOOTH_BASALT: 249, CALCITE: 250,
  AMETHYST_BLOCK: 251, AMETHYST_CLUSTER: 252, SCULK: 253, SCULK_VEIN: 254
});

const VALID_BLOCK_ID_TO_NAME = new Map();
for (const [bName, bId] of Object.entries(VALID_BLOCKS)) {
  VALID_BLOCK_ID_TO_NAME.set(bId, bName);
}

const BLOCK_PREVIEW_COLORS = {
  GRASS: '#5b9e3e', DIRT: '#866043', STONE: '#7d7d7d', COBBLESTONE: '#6e6e6e',
  SAND: '#dbd3a0', SANDSTONE: '#d8cb93', OAK_LOG: '#6c5232', OAK_PLANKS: '#a88652',
  OAK_LEAVES: '#4a8e2e', STONE_BRICKS: '#7a7a7a', BRICKS: '#9a4f3b',
  GLASS: '#a8e0f0', GLOWSTONE: '#f0c85a', OBSIDIAN: '#261a38', GOLD_BLOCK: '#f5cc3b',
  IRON_BLOCK: '#d8dce0', DIAMOND_BLOCK: '#52e0e4', EMERALD_BLOCK: '#2fd86c',
  WOOL_RED: '#b02e26', WOOL_BLUE: '#3a48ae', WOOL_YELLOW: '#eec82c',
  CONCRETE_WHITE: '#d8dce0', CONCRETE_CYAN: '#188090', CONCRETE_PURPLE: '#7024a6',
  CONCRETE_BLACK: '#161820', LANTERN: '#f0a838', AMETHYST_BLOCK: '#8e5ce0',
  DEEPSLATE: '#4a4d54', SCULK: '#0c2632', SHROOMLIGHT: '#f4a848'
};

const initializedDbs = new WeakSet();

// =============================================================================
// CORS, CSRF, Security Headers & Helpers
// =============================================================================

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
  const fetchSite = String(request.headers.get('Sec-Fetch-Site') || '').toLowerCase();
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
    return false;
  }
  return true;
}

function buildCorsHeaders(request) {
  const origin = request && request.headers ? (request.headers.get('Origin') || request.headers.get('origin')) : null;
  const headers = {
    ...SECURITY_HEADERS,
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Vary': 'Origin'
  };
  if (origin && isAllowedOrigin(origin, request)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Credentials'] = 'true';
  }
  return headers;
}

const AUTHOR_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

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

function getStorage(context) {
  const s = context && context.env ? context.env.STORAGE : null;
  if (s && typeof s.upload === 'function' && typeof s.get === 'function') {
    return s;
  }
  return null;
}

function utf8ByteLength(str) {
  return new TextEncoder().encode(String(str)).length;
}

function cleanText(val, maxLen, fallback = '') {
  const s = String(val == null ? '' : val)
    .replace(/[\r\n\t\x00-\x1f]+/g, ' ')
    .trim()
    .slice(0, maxLen);
  return s || fallback;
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

// =============================================================================
// Prototype-Safe JSON Parsing
// =============================================================================

class ValidationError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function assertNoForbiddenKeys(value, depth = 0) {
  if (depth > 24) {
    throw new ValidationError('Payload nesting depth exceeded');
  }
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      assertNoForbiddenKeys(value[i], depth + 1);
    }
    return;
  }
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (FORBIDDEN_KEYS.has(k)) {
      throw new ValidationError(`Forbidden object key: ${k}`);
    }
    assertNoForbiddenKeys(value[k], depth + 1);
  }
}

function safeParseJson(rawText) {
  if (typeof rawText !== 'string') {
    throw new ValidationError('Expected JSON string');
  }
  let parsed;
  try {
    parsed = JSON.parse(rawText, (key, value) => {
      if (FORBIDDEN_KEYS.has(key)) {
        throw new ValidationError(`Forbidden object key: ${key}`);
      }
      return value;
    });
  } catch (err) {
    if (err instanceof ValidationError) throw err;
    throw new ValidationError('Invalid JSON payload');
  }
  assertNoForbiddenKeys(parsed);
  return parsed;
}

function safeParseStoredJson(raw, fallback) {
  if (raw == null || raw === '') return fallback;
  if (typeof raw !== 'string') return raw;
  try {
    return safeParseJson(raw);
  } catch (_) {
    return fallback;
  }
}

// =============================================================================
// Auth Resolution (matches ov_sessions SHA-256 cookie / Bearer convention)
// =============================================================================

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
    if (key && !FORBIDDEN_KEYS.has(key)) {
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

async function resolveAuthenticatedUser(request, db, now) {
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

// =============================================================================
// Strict PNG 16x16 Header & Payload Validation
// =============================================================================

function decodeBase64Bytes(b64) {
  try {
    if (typeof Buffer !== 'undefined') {
      const buf = Buffer.from(b64, 'base64');
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    }
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch (_) {
    return null;
  }
}

function validatePng16x16DataUri(value, tileKey) {
  if (typeof value !== 'string') {
    throw new ValidationError(`Tile "${tileKey}" must be a 16x16 pixel array or PNG data URI`);
  }
  if (value.length > MAX_PNG_DATA_URI_LEN) {
    throw new ValidationError(`Tile "${tileKey}" PNG data URI exceeds ${MAX_PNG_DATA_URI_LEN} byte limit`);
  }
  const lower = value.toLowerCase();
  if (
    lower.includes('image/svg') ||
    lower.includes('text/html') ||
    lower.includes('javascript') ||
    lower.includes('<svg') ||
    lower.includes('<script')
  ) {
    throw new ValidationError(`Tile "${tileKey}" contains forbidden active content or non-PNG URI`);
  }
  const match = PNG_DATA_URI_RE.exec(value);
  if (!match) {
    throw new ValidationError(`Tile "${tileKey}" must be a valid base64 data:image/png;base64,... URI`);
  }
  const bytes = decodeBase64Bytes(match[1]);
  if (!bytes || bytes.length < 33) {
    throw new ValidationError(`Tile "${tileKey}" PNG binary is truncated or malformed`);
  }
  // Exact 8-byte PNG magic signature: 89 50 4E 47 0D 0A 1A 0A
  const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== PNG_SIG[i]) {
      throw new ValidationError(`Tile "${tileKey}" has invalid PNG header signature`);
    }
  }
  // First chunk must be IHDR (length 13, type 'IHDR')
  const ihdrLen = ((bytes[8] << 24) | (bytes[9] << 16) | (bytes[10] << 8) | bytes[11]) >>> 0;
  const isIhdr = bytes[12] === 0x49 && bytes[13] === 0x48 && bytes[14] === 0x44 && bytes[15] === 0x52;
  if (ihdrLen !== 13 || !isIhdr) {
    throw new ValidationError(`Tile "${tileKey}" PNG is missing valid IHDR chunk`);
  }
  const width = ((bytes[16] << 24) | (bytes[17] << 16) | (bytes[18] << 8) | bytes[19]) >>> 0;
  const height = ((bytes[20] << 24) | (bytes[21] << 16) | (bytes[22] << 8) | bytes[23]) >>> 0;
  if (width !== 16 || height !== 16) {
    throw new ValidationError(`Tile "${tileKey}" PNG dimensions must be exactly 16x16 (got ${width}x${height})`);
  }
  return value;
}

function validatePixelHex(px, tileKey) {
  if (px === null) return null;
  if (typeof px !== 'string' || !STRICT_PIXEL_HEX_RE.test(px)) {
    throw new ValidationError(`Tile "${tileKey}" pixel must be null or strict #RRGGBB / #RRGGBBAA hex`);
  }
  return px.toLowerCase();
}

function validateTileOverride(tileKey, rawTile) {
  // Format A: data:image/png;base64,... (strict 16x16 PNG)
  if (typeof rawTile === 'string') {
    return {
      normalized: validatePng16x16DataUri(rawTile, tileKey),
      sampleColor: null
    };
  }

  // Format B: Flat 256-entry array OR 16x16 2D array of #RRGGBB/#RRGGBBAA/null
  if (Array.isArray(rawTile)) {
    const flat = [];
    let sampleColor = null;
    if (rawTile.length === 256 && !Array.isArray(rawTile[0])) {
      for (let i = 0; i < 256; i++) {
        const c = validatePixelHex(rawTile[i], tileKey);
        flat.push(c);
        if (!sampleColor && c) sampleColor = c.slice(0, 7);
      }
      return { normalized: flat, sampleColor };
    }
    if (rawTile.length === 16 && Array.isArray(rawTile[0])) {
      for (let y = 0; y < 16; y++) {
        const row = rawTile[y];
        if (!Array.isArray(row) || row.length !== 16) {
          throw new ValidationError(`Tile "${tileKey}" 2D pixel grid must be exactly 16x16`);
        }
        for (let x = 0; x < 16; x++) {
          const c = validatePixelHex(row[x], tileKey);
          flat.push(c);
          if (!sampleColor && c) sampleColor = c.slice(0, 7);
        }
      }
      return { normalized: flat, sampleColor };
    }
    throw new ValidationError(`Tile "${tileKey}" pixel array must be 16x16 (256 pixels)`);
  }

  // Format C: Indexed palette object { palette: [hex|null, ...], pixels|indices: [256 ints] }
  if (rawTile && typeof rawTile === 'object') {
    const pal = rawTile.palette;
    const idxList = Array.isArray(rawTile.pixels) ? rawTile.pixels : rawTile.indices;
    if (!Array.isArray(pal) || pal.length < 1 || pal.length > 256) {
      throw new ValidationError(`Tile "${tileKey}" palette must contain 1..256 entries`);
    }
    if (!Array.isArray(idxList) || idxList.length !== 256) {
      throw new ValidationError(`Tile "${tileKey}" indexed pixel list must have exactly 256 entries`);
    }
    const cleanPal = [];
    let sampleColor = null;
    for (let i = 0; i < pal.length; i++) {
      const c = validatePixelHex(pal[i], tileKey);
      cleanPal.push(c);
      if (!sampleColor && c) sampleColor = c.slice(0, 7);
    }
    const cleanIdx = [];
    for (let i = 0; i < 256; i++) {
      const v = idxList[i];
      if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v >= cleanPal.length) {
        throw new ValidationError(`Tile "${tileKey}" pixel palette index out of range`);
      }
      cleanIdx.push(v);
    }
    return {
      normalized: { palette: cleanPal, pixels: cleanIdx },
      sampleColor
    };
  }

  throw new ValidationError(`Tile "${tileKey}" has unsupported format`);
}

function validatePreviewColors(rawColors, fallbackColors) {
  if (rawColors === undefined || rawColors === null) {
    return (fallbackColors || []).slice(0, MAX_PREVIEW_COLORS);
  }
  if (!Array.isArray(rawColors)) {
    throw new ValidationError('previewColors must be an array of hex colors');
  }
  if (rawColors.length > MAX_PREVIEW_COLORS) {
    throw new ValidationError(`previewColors may contain at most ${MAX_PREVIEW_COLORS} colors`);
  }
  const out = [];
  for (let i = 0; i < rawColors.length; i++) {
    const raw = rawColors[i];
    if (typeof raw !== 'string') {
      throw new ValidationError('Each preview color must be a valid hex string');
    }
    const trimmed = raw.trim();
    const len = trimmed.length;
    if (!PREVIEW_HEX_RE.test(trimmed) || !(len === 4 || len === 5 || len === 7 || len === 9)) {
      throw new ValidationError(`Invalid preview color hex: "${trimmed.slice(0, 24)}"`);
    }
    out.push(trimmed.toLowerCase());
  }
  return out;
}

function validateResourcePackPayload(rawPayload) {
  let obj = rawPayload;
  if (typeof obj === 'string') {
    obj = safeParseJson(obj);
  } else {
    assertNoForbiddenKeys(obj);
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    throw new ValidationError('Resource pack payload must be a JSON object');
  }
  const rawTiles = obj.tiles;
  if (!rawTiles || typeof rawTiles !== 'object' || Array.isArray(rawTiles)) {
    throw new ValidationError('Resource pack payload must include a "tiles" object');
  }

  const keys = Object.keys(rawTiles);
  if (keys.length === 0) {
    throw new ValidationError('Resource pack must override at least 1 tile');
  }
  if (keys.length > MAX_TILES_PER_PACK) {
    throw new ValidationError(`Resource pack exceeds maximum of ${MAX_TILES_PER_PACK} tile overrides`);
  }

  const cleanTiles = Object.create(null);
  const derivedPreview = [];
  for (let i = 0; i < keys.length; i++) {
    const rawKey = keys[i];
    if (FORBIDDEN_KEYS.has(rawKey)) {
      throw new ValidationError(`Forbidden tile key: ${rawKey}`);
    }
    const normalizedKey = String(rawKey).trim().toUpperCase();
    if (!VALID_TILE_KEYS.has(normalizedKey)) {
      throw new ValidationError(`Invalid tile key: "${String(rawKey).slice(0, 48)}"`);
    }
    if (cleanTiles[normalizedKey] !== undefined) {
      throw new ValidationError(`Duplicate tile key: "${normalizedKey}"`);
    }
    const { normalized, sampleColor } = validateTileOverride(normalizedKey, rawTiles[rawKey]);
    cleanTiles[normalizedKey] = normalized;
    if (sampleColor && derivedPreview.length < 6 && !derivedPreview.includes(sampleColor)) {
      derivedPreview.push(sampleColor);
    }
  }

  // Copy into plain object with null-prototype safe construction for JSON.stringify
  const safeTilesObj = {};
  for (const k of Object.keys(cleanTiles)) {
    safeTilesObj[k] = cleanTiles[k];
  }

  const normalizedPayload = {
    format: 'openvoxel_resource_pack_v1',
    tileSize: 16,
    tiles: safeTilesObj
  };

  const serialized = JSON.stringify(normalizedPayload);
  const byteSize = utf8ByteLength(serialized);
  if (byteSize > MAX_PAYLOAD_BYTES) {
    throw new ValidationError(`Resource pack payload exceeds 4.5 MiB limit (${byteSize} bytes)`, 413);
  }

  return {
    serialized,
    byteSize,
    tileCount: Object.keys(safeTilesObj).length,
    fallbackPreviewColors: derivedPreview.length ? derivedPreview : ['#5b9e3e', '#866043', '#7d7d7d', '#a88652'],
    previewExtra: { tileKeys: Object.keys(safeTilesObj).slice(0, 12) }
  };
}

function validateSchematicPayload(rawPayload) {
  let obj = rawPayload;
  if (typeof obj === 'string') {
    obj = safeParseJson(obj);
  } else {
    assertNoForbiddenKeys(obj);
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    throw new ValidationError('Schematic payload must be a JSON object');
  }

  if (!Array.isArray(obj.size) || obj.size.length !== 3) {
    throw new ValidationError('Schematic must include size: [w, h, d]');
  }
  const [w, h, d] = obj.size;
  if (
    typeof w !== 'number' || !Number.isFinite(w) || !Number.isInteger(w) || w < 1 || w > MAX_SCHEMATIC_AXIS ||
    typeof h !== 'number' || !Number.isFinite(h) || !Number.isInteger(h) || h < 1 || h > MAX_SCHEMATIC_AXIS ||
    typeof d !== 'number' || !Number.isFinite(d) || !Number.isInteger(d) || d < 1 || d > MAX_SCHEMATIC_AXIS
  ) {
    throw new ValidationError(`Schematic size dimensions must be finite positive integers <= ${MAX_SCHEMATIC_AXIS}`);
  }

  if (!Array.isArray(obj.palette) || obj.palette.length < 1 || obj.palette.length > MAX_SCHEMATIC_PALETTE) {
    throw new ValidationError(`Schematic palette must be an array of 1..${MAX_SCHEMATIC_PALETTE} valid block IDs`);
  }

  const cleanPalette = [];
  const derivedPreview = [];
  for (let i = 0; i < obj.palette.length; i++) {
    const entry = obj.palette[i];
    let blockName = null;
    if (typeof entry === 'string') {
      const upper = entry.trim().toUpperCase();
      if (Object.prototype.hasOwnProperty.call(VALID_BLOCKS, upper)) {
        blockName = upper;
      }
    } else if (typeof entry === 'number' && Number.isInteger(entry) && VALID_BLOCK_ID_TO_NAME.has(entry)) {
      blockName = VALID_BLOCK_ID_TO_NAME.get(entry);
    }
    if (!blockName) {
      throw new ValidationError(`Invalid block ID in schematic palette at index ${i}`);
    }
    cleanPalette.push(blockName);
    const swatch = BLOCK_PREVIEW_COLORS[blockName];
    if (swatch && derivedPreview.length < 6 && !derivedPreview.includes(swatch)) {
      derivedPreview.push(swatch);
    }
  }

  const rawVoxels = Array.isArray(obj.voxels) ? obj.voxels : (Array.isArray(obj.blocks) ? obj.blocks : null);
  if (!rawVoxels) {
    throw new ValidationError('Schematic must include a "voxels" array');
  }
  if (rawVoxels.length < 1) {
    throw new ValidationError('Schematic must contain at least 1 voxel');
  }
  const maxVolume = Math.min(MAX_SCHEMATIC_VOXELS, w * h * d);
  if (rawVoxels.length > MAX_SCHEMATIC_VOXELS) {
    throw new ValidationError(`Schematic exceeds maximum of ${MAX_SCHEMATIC_VOXELS} voxels`);
  }
  if (rawVoxels.length > maxVolume) {
    throw new ValidationError('Schematic voxel count exceeds bounding box volume');
  }

  const cleanVoxels = [];
  for (let i = 0; i < rawVoxels.length; i++) {
    const v = rawVoxels[i];
    if (!Array.isArray(v) || (v.length !== 4 && v.length !== 5)) {
      throw new ValidationError(`Schematic voxel at index ${i} must be [x, y, z, paletteIndex, meta?]`);
    }
    const [x, y, z, pIdx] = v;
    const meta = v.length === 5 ? v[4] : 0;
    if (
      typeof x !== 'number' || !Number.isInteger(x) || x < 0 || x >= w ||
      typeof y !== 'number' || !Number.isInteger(y) || y < 0 || y >= h ||
      typeof z !== 'number' || !Number.isInteger(z) || z < 0 || z >= d ||
      typeof pIdx !== 'number' || !Number.isInteger(pIdx) || pIdx < 0 || pIdx >= cleanPalette.length ||
      typeof meta !== 'number' || !Number.isInteger(meta) || meta < 0 || meta > 255
    ) {
      throw new ValidationError(`Schematic voxel at index ${i} has out-of-bounds coordinates or palette index`);
    }
    cleanVoxels.push(meta !== 0 ? [x, y, z, pIdx, meta] : [x, y, z, pIdx]);
  }

  const normalizedPayload = {
    format: 'openvoxel_schematic_v1',
    size: [w, h, d],
    palette: cleanPalette,
    voxels: cleanVoxels
  };

  const serialized = JSON.stringify(normalizedPayload);
  const byteSize = utf8ByteLength(serialized);
  if (byteSize > MAX_PAYLOAD_BYTES) {
    throw new ValidationError(`Schematic payload exceeds 4.5 MiB limit (${byteSize} bytes)`, 413);
  }

  return {
    serialized,
    byteSize,
    tileCount: cleanVoxels.length,
    fallbackPreviewColors: derivedPreview.length ? derivedPreview : ['#7a7a7a', '#a88652', '#5b9e3e', '#f0a838'],
    previewExtra: { size: [w, h, d], voxelCount: cleanVoxels.length, paletteCount: cleanPalette.length }
  };
}

// =============================================================================
// Database Schema & Serialization
// =============================================================================

async function ensureSchema(db) {
  if (initializedDbs.has(db)) return;

  await db.prepare(
    `CREATE TABLE IF NOT EXISTS ov_packs (
      id VARCHAR(64) NOT NULL,
      kind VARCHAR(24) NOT NULL,
      name VARCHAR(80) NOT NULL,
      description VARCHAR(280) NOT NULL DEFAULT '',
      version VARCHAR(24) NOT NULL DEFAULT '1.0.0',
      author_id VARCHAR(64) NOT NULL,
      author_name VARCHAR(48) NOT NULL DEFAULT 'Anonymous',
      parent_id VARCHAR(64) NOT NULL DEFAULT '',
      remix_count INT NOT NULL DEFAULT 0,
      downloads INT NOT NULL DEFAULT 0,
      likes INT NOT NULL DEFAULT 0,
      tile_count INT NOT NULL DEFAULT 0,
      preview_json TEXT NOT NULL,
      storage_id VARCHAR(64) NOT NULL DEFAULT '',
      payload_blob MEDIUMTEXT NOT NULL,
      byte_size INT NOT NULL DEFAULT 0,
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL,
      PRIMARY KEY (id),
      INDEX idx_ov_packs_kind_created (kind, created_at),
      INDEX idx_ov_packs_kind_likes (kind, likes),
      INDEX idx_ov_packs_kind_downloads (kind, downloads),
      INDEX idx_ov_packs_author (author_id),
      INDEX idx_ov_packs_parent (parent_id)
    )`
  ).run();

  await db.prepare(
    `CREATE TABLE IF NOT EXISTS ov_pack_likes (
      pack_id VARCHAR(64) NOT NULL,
      user_id VARCHAR(64) NOT NULL,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (pack_id, user_id),
      INDEX idx_ov_pack_likes_user (user_id)
    )`
  ).run();

  initializedDbs.add(db);
}

function serializePackMeta(row) {
  const previewParsed = safeParseStoredJson(row.preview_json, {});
  const rawColors = Array.isArray(previewParsed)
    ? previewParsed
    : (previewParsed && Array.isArray(previewParsed.colors) ? previewParsed.colors : []);
  const safeColors = rawColors.filter((c) => typeof c === 'string' && PREVIEW_HEX_RE.test(c));

  const out = {
    id: row.id,
    kind: row.kind,
    name: row.name,
    description: row.description || '',
    version: row.version || '1.0.0',
    authorId: row.author_id || '',
    authorName: row.author_name || 'Anonymous',
    parentId: row.parent_id || '',
    remixCount: Number(row.remix_count) || 0,
    downloads: Number(row.downloads) || 0,
    likes: Number(row.likes) || 0,
    tileCount: Number(row.tile_count) || 0,
    previewColors: safeColors,
    preview: (previewParsed && typeof previewParsed === 'object' && !Array.isArray(previewParsed))
      ? { ...previewParsed, colors: safeColors }
      : { colors: safeColors },
    storageId: row.storage_id || '',
    byteSize: Number(row.byte_size) || 0,
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0
  };
  return out;
}

// =============================================================================
// HTTP Method Handlers
// =============================================================================

export async function OPTIONS(request) {
  return new Response(null, { status: 204, headers: buildCorsHeaders(request) });
}

export async function GET(request, context) {
  const db = getDb(context);
  const storage = getStorage(context);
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

    const id = cleanText(url.searchParams.get('id'), 64, '');

    // Single pack/schematic fetch with full payload + downloads increment
    if (id) {
      if (!PACK_ID_RE.test(id)) {
        return jsonResponse(request, { ok: false, error: 'Invalid pack id' }, 400);
      }
      const row = await db.prepare(
        `SELECT id, kind, name, description, version, author_id, author_name, parent_id,
                remix_count, downloads, likes, tile_count, preview_json, storage_id,
                payload_blob, byte_size, created_at, updated_at
         FROM ov_packs WHERE id = ?`
      ).bind(id).first();

      if (!row) {
        return jsonResponse(request, { ok: false, error: 'Pack not found' }, 404);
      }

      let rawPayloadText = '';
      if (row.storage_id && storage) {
        try {
          const objResp = await storage.get(row.storage_id);
          if (objResp) {
            if (typeof objResp === 'string') {
              rawPayloadText = objResp;
            } else if (typeof objResp.text === 'function') {
              rawPayloadText = await objResp.text();
            } else if (typeof objResp.arrayBuffer === 'function') {
              rawPayloadText = new TextDecoder().decode(await objResp.arrayBuffer());
            } else if (objResp instanceof Uint8Array || objResp instanceof ArrayBuffer) {
              rawPayloadText = new TextDecoder().decode(objResp);
            } else {
              rawPayloadText = String(objResp);
            }
          }
        } catch (storageErr) {
          console.error('[api/packs GET storage.get]', storageErr && storageErr.message ? storageErr.message : storageErr);
        }
      }
      if (!rawPayloadText && row.payload_blob) {
        rawPayloadText = row.payload_blob;
      }

      const payload = safeParseStoredJson(rawPayloadText, null);
      if (!payload) {
        return jsonResponse(request, { ok: false, error: 'Pack payload is unavailable' }, 404);
      }

      await db.prepare('UPDATE ov_packs SET downloads = downloads + 1 WHERE id = ?').bind(id).run();
      row.downloads = (Number(row.downloads) || 0) + 1;

      let likedByMe = false;
      const viewer = await resolveAuthenticatedUser(request, db, now);
      if (viewer) {
        const likeRow = await db.prepare(
          'SELECT pack_id FROM ov_pack_likes WHERE pack_id = ? AND user_id = ?'
        ).bind(id, viewer.id).first();
        likedByMe = Boolean(likeRow);
      }

      const pack = serializePackMeta(row);
      pack.payload = payload;
      pack.likedByMe = likedByMe;

      return jsonResponse(request, {
        ok: true,
        pack,
        serverTime: now
      }, 200);
    }

    // Browse / list packs & schematics (metadata only — strictly excludes heavy payload_blob!)
    const kindRaw = cleanText(url.searchParams.get('kind'), 24, '').toLowerCase();
    const kind = VALID_KINDS.has(kindRaw) ? kindRaw : '';
    const sortRaw = cleanText(url.searchParams.get('sort'), 16, 'popular').toLowerCase();
    const sort = VALID_SORTS.has(sortRaw) ? sortRaw : 'popular';
    const remixesOf = cleanText(url.searchParams.get('remixesOf'), 64, '');
    const authorId = cleanText(url.searchParams.get('authorId'), 64, '');
    const q = cleanText(url.searchParams.get('q'), 80, '').toLowerCase();

    if (remixesOf && !PACK_ID_RE.test(remixesOf)) {
      return jsonResponse(request, { ok: false, error: 'Invalid remixesOf id' }, 400);
    }
    if (authorId && !AUTHOR_ID_RE.test(authorId)) {
      return jsonResponse(request, { ok: false, error: 'Invalid authorId' }, 400);
    }

    const limitRaw = Number(url.searchParams.get('limit') || 24);
    const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(50, Math.floor(limitRaw))) : 24;
    const offsetRaw = Number(url.searchParams.get('offset') || 0);
    const offset = Number.isFinite(offsetRaw) ? Math.max(0, Math.min(10000, Math.floor(offsetRaw))) : 0;

    let orderBy = 'likes DESC, downloads DESC, created_at DESC';
    if (sort === 'newest') orderBy = 'created_at DESC';
    else if (sort === 'downloads') orderBy = 'downloads DESC, likes DESC, created_at DESC';

    const whereClauses = [];
    const bindParams = [];
    if (kind) {
      whereClauses.push('kind = ?');
      bindParams.push(kind);
    }
    if (remixesOf) {
      whereClauses.push('parent_id = ?');
      bindParams.push(remixesOf);
    }
    if (authorId) {
      whereClauses.push('author_id = ?');
      bindParams.push(authorId);
    }

    const whereSql = whereClauses.length ? `WHERE ${whereClauses.join(' AND ')}` : '';
    // Explicitly omit payload_blob in listing query
    const querySql = `SELECT id, kind, name, description, version, author_id, author_name, parent_id,
                             remix_count, downloads, likes, tile_count, preview_json, storage_id,
                             byte_size, created_at, updated_at
                      FROM ov_packs
                      ${whereSql}
                      ORDER BY ${orderBy}
                      LIMIT ? OFFSET ?`;

    const fetchLimit = q ? 200 : limit + 1;
    const fetchOffset = q ? 0 : offset;
    const stmt = db.prepare(querySql).bind(...bindParams, fetchLimit, fetchOffset);
    const res = await stmt.all();
    const rows = Array.isArray(res && res.results) ? res.results : (Array.isArray(res) ? res : []);

    let items = rows.map(serializePackMeta);
    let hasMore = false;

    if (q) {
      items = items.filter((it) => {
        const hay = `${it.name} ${it.description} ${it.authorName} ${it.version}`.toLowerCase();
        return hay.includes(q);
      });
      hasMore = items.length > offset + limit;
      items = items.slice(offset, offset + limit);
    } else {
      hasMore = items.length > limit;
      if (hasMore) items = items.slice(0, limit);
    }

    return jsonResponse(request, {
      ok: true,
      kind: kind || 'all',
      sort,
      remixesOf,
      query: q,
      items,
      count: items.length,
      limit,
      offset,
      hasMore,
      serverTime: now
    }, 200);
  } catch (err) {
    console.error('[api/packs GET]', err && err.message ? err.message : err);
    return jsonResponse(request, { ok: false, error: 'Internal server error' }, 500);
  }
}

export async function POST(request, context) {
  if (!validateCsrfOrigin(request)) {
    return jsonResponse(request, { ok: false, error: 'Cross-origin request rejected' }, 403);
  }

  const db = getDb(context);
  const storage = getStorage(context);
  const now = Date.now();
  if (!db) {
    return jsonResponse(request, { ok: false, error: 'Database binding (env.DB) is unavailable' }, 503);
  }

  const contentLength = request && request.headers ? Number(request.headers.get('Content-Length') || 0) : 0;
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return jsonResponse(request, { ok: false, error: 'Request payload too large' }, 413);
  }

  let body;
  try {
    const rawText = await request.text();
    if (rawText && utf8ByteLength(rawText) > MAX_BODY_BYTES) {
      return jsonResponse(request, { ok: false, error: 'Request payload too large' }, 413);
    }
    body = rawText && rawText.trim() ? safeParseJson(rawText) : {};
  } catch (parseErr) {
    if (parseErr instanceof ValidationError) {
      return jsonResponse(request, { ok: false, error: parseErr.message }, parseErr.status || 400);
    }
    return jsonResponse(request, { ok: false, error: 'Invalid JSON request body' }, 400);
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return jsonResponse(request, { ok: false, error: 'Request body must be a JSON object' }, 400);
  }

  const action = cleanText(body.action, 24, 'publish').toLowerCase();

  try {
    await ensureSchema(db);

    const user = await resolveAuthenticatedUser(request, db, now);
    if (!user) {
      return jsonResponse(request, { ok: false, error: 'Authentication required' }, 401);
    }

    // Action: Deduplicated like toggle
    if (action === 'like') {
      const id = cleanText(body.id || body.packId, 64, '');
      if (!id || !PACK_ID_RE.test(id)) {
        return jsonResponse(request, { ok: false, error: 'Valid pack id is required' }, 400);
      }

      const existing = await db.prepare(
        'SELECT id, likes FROM ov_packs WHERE id = ?'
      ).bind(id).first();
      if (!existing) {
        return jsonResponse(request, { ok: false, error: 'Pack not found' }, 404);
      }

      const existingLike = await db.prepare(
        'SELECT pack_id FROM ov_pack_likes WHERE pack_id = ? AND user_id = ?'
      ).bind(id, user.id).first();

      let liked;
      let nextLikes;
      if (existingLike) {
        await db.prepare(
          'DELETE FROM ov_pack_likes WHERE pack_id = ? AND user_id = ?'
        ).bind(id, user.id).run();
        await db.prepare(
          'UPDATE ov_packs SET likes = CASE WHEN likes > 0 THEN likes - 1 ELSE 0 END WHERE id = ?'
        ).bind(id).run();
        liked = false;
        nextLikes = Math.max(0, (Number(existing.likes) || 0) - 1);
      } else {
        let inserted = true;
        try {
          await db.prepare(
            'INSERT INTO ov_pack_likes (pack_id, user_id, created_at) VALUES (?, ?, ?)'
          ).bind(id, user.id, now).run();
        } catch (likeErr) {
          const msg = String(likeErr && likeErr.message ? likeErr.message : '');
          if (/duplicate|unique/i.test(msg)) {
            inserted = false;
          } else {
            throw likeErr;
          }
        }
        if (inserted) {
          await db.prepare(
            'UPDATE ov_packs SET likes = likes + 1 WHERE id = ?'
          ).bind(id).run();
          nextLikes = (Number(existing.likes) || 0) + 1;
        } else {
          nextLikes = Number(existing.likes) || 0;
        }
        liked = true;
      }

      return jsonResponse(request, {
        ok: true,
        action: 'like',
        id,
        liked,
        likes: nextLikes,
        serverTime: now
      }, 200);
    }

    // Action: Publish or Remix a Resource Pack / Schematic
    if (action === 'publish') {
      const kind = cleanText(body.kind, 24, '').toLowerCase();
      if (!VALID_KINDS.has(kind)) {
        return jsonResponse(request, { ok: false, error: 'kind must be "resource_pack" or "schematic"' }, 400);
      }

      const name = cleanText(body.name, 80, '');
      if (name.length < 2) {
        return jsonResponse(request, { ok: false, error: 'name must be at least 2 characters' }, 400);
      }

      const description = cleanText(body.description, 280, '');
      const versionRaw = cleanText(body.version, 24, '1.0.0');
      if (!VERSION_RE.test(versionRaw)) {
        return jsonResponse(request, { ok: false, error: 'version must match semver/tag format (e.g. 1.0.0)' }, 400);
      }

      // Enforce per-user quota (max 20 packs)
      const countRow = await db.prepare(
        'SELECT COUNT(*) AS cnt FROM ov_packs WHERE author_id = ?'
      ).bind(user.id).first();
      const userCount = Number((countRow && (countRow.cnt !== undefined ? countRow.cnt : countRow['COUNT(*)'])) || 0);
      if (userCount >= MAX_PACKS_PER_USER) {
        return jsonResponse(request, {
          ok: false,
          code: 'QUOTA_EXCEEDED',
          error: `Maximum of ${MAX_PACKS_PER_USER} packs per user reached`,
          count: userCount,
          maxPacks: MAX_PACKS_PER_USER
        }, 403);
      }

      // Optional remix lineage validation
      const parentId = cleanText(body.parentId !== undefined ? body.parentId : body.parent_id, 64, '');
      if (parentId) {
        if (!PACK_ID_RE.test(parentId)) {
          return jsonResponse(request, { ok: false, error: 'Invalid parent_id format' }, 400);
        }
        const parentRow = await db.prepare(
          'SELECT id, kind FROM ov_packs WHERE id = ?'
        ).bind(parentId).first();
        if (!parentRow) {
          return jsonResponse(request, { ok: false, error: 'Parent pack/schematic not found for remix' }, 404);
        }
        if (parentRow.kind !== kind) {
          return jsonResponse(request, { ok: false, error: 'Remix kind must match parent kind' }, 400);
        }
      }

      // Validate payload & preview colors
      let validated;
      let previewColors;
      try {
        const rawPayload = body.payload !== undefined ? body.payload : body.data;
        validated = kind === 'resource_pack'
          ? validateResourcePackPayload(rawPayload)
          : validateSchematicPayload(rawPayload);
        const rawPreviewColors = body.previewColors !== undefined
          ? body.previewColors
          : (body.preview && Array.isArray(body.preview.colors) ? body.preview.colors : (Array.isArray(body.preview) ? body.preview : undefined));
        previewColors = validatePreviewColors(rawPreviewColors, validated.fallbackPreviewColors);
      } catch (valErr) {
        const status = valErr instanceof ValidationError && valErr.status ? valErr.status : 400;
        return jsonResponse(request, { ok: false, error: valErr.message }, status);
      }

      const id = `pk_${kind === 'resource_pack' ? 'rp' : 'sc'}_${randomHex(8)}`;
      const previewJson = JSON.stringify({
        colors: previewColors,
        ...validated.previewExtra
      });

      let storageId = '';
      let payloadBlob = '';
      if (storage) {
        try {
          const blob = new Blob([validated.serialized], { type: 'application/json' });
          const uploaded = await storage.upload(blob, { public: false });
          if (uploaded && uploaded.id) {
            storageId = String(uploaded.id).slice(0, 64);
          } else {
            payloadBlob = validated.serialized;
          }
        } catch (uploadErr) {
          console.error('[api/packs storage upload fallback]', uploadErr && uploadErr.message ? uploadErr.message : uploadErr);
          payloadBlob = validated.serialized;
        }
      } else {
        payloadBlob = validated.serialized;
      }

      // Author strictly bound to authenticated session user
      const authorId = user.id;
      const authorName = user.username;

      try {
        await db.prepare(
          `INSERT INTO ov_packs (
            id, kind, name, description, version, author_id, author_name, parent_id,
            remix_count, downloads, likes, tile_count, preview_json, storage_id,
            payload_blob, byte_size, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          id,
          kind,
          name,
          description,
          versionRaw,
          authorId,
          authorName,
          parentId,
          validated.tileCount,
          previewJson,
          storageId,
          payloadBlob,
          validated.byteSize,
          now,
          now
        ).run();
      } catch (insertErr) {
        if (storageId && storage && typeof storage.delete === 'function') {
          try { await storage.delete(storageId); } catch (_) {}
        }
        throw insertErr;
      }

      if (parentId) {
        await db.prepare(
          'UPDATE ov_packs SET remix_count = remix_count + 1, updated_at = ? WHERE id = ?'
        ).bind(now, parentId).run();
      }

      const pack = serializePackMeta({
        id,
        kind,
        name,
        description,
        version: versionRaw,
        author_id: authorId,
        author_name: authorName,
        parent_id: parentId,
        remix_count: 0,
        downloads: 0,
        likes: 0,
        tile_count: validated.tileCount,
        preview_json: previewJson,
        storage_id: storageId,
        byte_size: validated.byteSize,
        created_at: now,
        updated_at: now
      });

      return jsonResponse(request, {
        ok: true,
        action: 'publish',
        storageMode: storageId ? 'object_storage' : 'db_fallback',
        pack,
        serverTime: now
      }, 201);
    }

    return jsonResponse(request, { ok: false, error: `Unsupported action: ${action}` }, 400);
  } catch (err) {
    console.error('[api/packs POST]', err && err.message ? err.message : err);
    return jsonResponse(request, { ok: false, error: 'Internal server error' }, 500);
  }
}

export async function PUT(request) {
  return jsonResponse(request, { ok: false, error: 'Use POST /api/packs to publish, remix, or like items' }, 405, {
    Allow: 'GET, POST, DELETE, OPTIONS'
  });
}

export async function DELETE(request, context) {
  if (!validateCsrfOrigin(request)) {
    return jsonResponse(request, { ok: false, error: 'Cross-origin request rejected' }, 403);
  }

  const db = getDb(context);
  const storage = getStorage(context);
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
    const user = await resolveAuthenticatedUser(request, db, now);
    if (!user) {
      return jsonResponse(request, { ok: false, error: 'Authentication required' }, 401);
    }

    let id = cleanText(url.searchParams.get('id'), 64, '');
    if (!id) {
      try {
        const text = await request.text();
        if (text && utf8ByteLength(text) <= 4096 && text.trim()) {
          const parsed = safeParseJson(text);
          if (parsed && parsed.id) id = cleanText(parsed.id, 64, '');
        }
      } catch (_) {}
    }

    if (!id || !PACK_ID_RE.test(id)) {
      return jsonResponse(request, { ok: false, error: 'Valid pack id is required' }, 400);
    }

    const existing = await db.prepare(
      'SELECT id, author_id, storage_id, parent_id FROM ov_packs WHERE id = ?'
    ).bind(id).first();
    if (!existing) {
      return jsonResponse(request, { ok: false, error: 'Pack not found' }, 404);
    }
    if (existing.author_id !== user.id) {
      return jsonResponse(request, { ok: false, error: 'Only the pack author can delete this item' }, 403);
    }

    await db.prepare('DELETE FROM ov_pack_likes WHERE pack_id = ?').bind(id).run();
    await db.prepare('DELETE FROM ov_packs WHERE id = ? AND author_id = ?').bind(id, user.id).run();
    if (existing.parent_id) {
      try {
        await db.prepare(
          'UPDATE ov_packs SET remix_count = CASE WHEN remix_count > 0 THEN remix_count - 1 ELSE 0 END WHERE id = ?'
        ).bind(existing.parent_id).run();
      } catch (_) {}
    }

    if (existing.storage_id && storage && typeof storage.delete === 'function') {
      try {
        await storage.delete(existing.storage_id);
      } catch (storageErr) {
        console.error('[api/packs DELETE storage.delete]', storageErr && storageErr.message ? storageErr.message : storageErr);
      }
    }

    return jsonResponse(request, {
      ok: true,
      deleted: true,
      id,
      serverTime: now
    }, 200);
  } catch (err) {
    console.error('[api/packs DELETE]', err && err.message ? err.message : err);
    return jsonResponse(request, { ok: false, error: 'Internal server error' }, 500);
  }
}
