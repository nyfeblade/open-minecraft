(function (MC) {
  'use strict';

  var TILE_SIZE = 16;
  var LAYER_BYTES = TILE_SIZE * TILE_SIZE * 4;
  var MAX_TILES_PER_PACK = 128;
  var MAX_SCHEMATIC_AXIS = 64;
  var MAX_SCHEMATIC_VOXELS = 65536;
  var STORAGE_ACTIVE_ID_KEY = 'openvoxel_active_pack_id';
  var STORAGE_ACTIVE_DATA_KEY = 'openvoxel_active_pack_data';
  var API_ENDPOINT = '/api/packs';

  var FORBIDDEN_KEYS = Object.create(null);
  FORBIDDEN_KEYS['__proto__'] = true;
  FORBIDDEN_KEYS['constructor'] = true;
  FORBIDDEN_KEYS['prototype'] = true;

  var PREVIEW_HEX_RE = /^#[0-9a-fA-F]{3,8}$/;
  var STRICT_PIXEL_HEX_RE = /^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$/;
  var PNG_DATA_URI_RE = /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/;

  // Complete OpenVoxel MC.TEX fallback index map (matches src/registry.js indices 0..241)
  var FALLBACK_TEX = {
    GRASS_TOP: 0, GRASS_SIDE: 1, DIRT: 2, STONE: 3, COBBLESTONE: 4, SAND: 5,
    SANDSTONE_TOP: 6, SANDSTONE_SIDE: 7, GRAVEL: 8, CLAY: 9, SNOW: 10, ICE: 11,
    BEDROCK: 12, WATER: 13, LAVA: 14, OAK_LOG_SIDE: 15, OAK_LOG_TOP: 16,
    OAK_PLANKS: 17, OAK_LEAVES: 18, BIRCH_LOG_SIDE: 19, BIRCH_LOG_TOP: 20,
    BIRCH_PLANKS: 21, BIRCH_LEAVES: 22, SPRUCE_LOG_SIDE: 23, SPRUCE_LOG_TOP: 24,
    SPRUCE_PLANKS: 25, SPRUCE_LEAVES: 26, COAL_ORE: 27, IRON_ORE: 28,
    GOLD_ORE: 29, DIAMOND_ORE: 30, REDSTONE_ORE: 31, CRAFTING_TOP: 32,
    CRAFTING_SIDE: 33, FURNACE_FRONT: 34, FURNACE_LIT_FRONT: 35,
    FURNACE_SIDE: 36, FURNACE_TOP: 37, CHEST_FRONT: 38, CHEST_SIDE: 39,
    CHEST_TOP: 40, TORCH: 41, GLASS: 42, BRICKS: 43, TNT_TOP: 44, TNT_SIDE: 45,
    TNT_BOTTOM: 46, CACTUS_TOP: 47, CACTUS_SIDE: 48, TALL_GRASS: 49, POPPY: 50,
    DANDELION: 51, SUGAR_CANE: 52, LADDER: 53, WOOL: 54, CRACK_0: 55,
    CRACK_1: 56, CRACK_2: 57, CRACK_3: 58, CRACK_4: 59, CRACK_5: 60,
    CRACK_6: 61, CRACK_7: 62, WHITE: 63, OBSIDIAN: 64, NETHERRACK: 65,
    GLOWSTONE: 66, PORTAL: 67, OAK_DOOR: 68, BED_TOP: 69, BED_SIDE: 70,
    MOSSY_COBBLE: 71, FIRE: 72, OAK_FENCE: 73, BOOKSHELF_SIDE: 74,
    LAPIS_ORE: 75, EMERALD_ORE: 76, END_STONE: 77, END_PORTAL_FRAME_TOP: 78,
    END_PORTAL_FRAME_SIDE: 79, END_PORTAL_EYE: 80, END_PORTAL_STARFIELD: 81,
    ENCHANTING_TOP: 82, ENCHANTING_SIDE: 83, ENCHANTING_BOTTOM: 84,
    FARMLAND_DRY: 85, FARMLAND_WET: 86, WHEAT_0: 87, WHEAT_1: 88, WHEAT_2: 89,
    WHEAT_3: 90, REDSTONE_WIRE_DOT: 91, REDSTONE_WIRE_LINE: 92,
    REDSTONE_TORCH_ON: 93, REDSTONE_TORCH_OFF: 94, LEVER_BASE: 95,
    REDSTONE_LAMP_OFF: 96, REDSTONE_LAMP_ON: 97, DRAGON_EGG: 98,
    GRASS_TOP_GRAY: 99, GRASS_SIDE_OVERLAY: 100, LEAVES_OAK_GRAY: 101,
    CHEST_LATCH: 102, ANVIL_TOP: 103, ANVIL_SIDE: 104, BREWING_BASE: 105,
    BREWING_STAND: 106, NETHER_BRICK: 107, NETHER_WART_0: 108,
    NETHER_WART_1: 109, NETHER_WART_2: 110, NETHER_WART_3: 111, SOUL_SAND: 112,
    STONE_BRICKS: 113, STONE_BRICKS_MOSSY: 114, STONE_BRICKS_CRACKED: 115,
    STONE_BRICKS_CHISELED: 116, IRON_BARS: 117, WITHER_SKULL_FRONT: 118,
    WITHER_SKULL_SIDE: 119, RAIL_STRAIGHT: 120, RAIL_CURVED: 121,
    POWERED_RAIL_OFF: 122, POWERED_RAIL_ON: 123, PISTON_TOP: 124,
    PISTON_TOP_STICKY: 125, PISTON_SIDE: 126, PISTON_BOTTOM: 127,
    PISTON_INNER: 128, REPEATER_OFF: 129, REPEATER_ON: 130,
    ENDER_CHEST_FRONT: 131, ENDER_CHEST_SIDE: 132, ENDER_CHEST_TOP: 133,
    JUKEBOX_TOP: 134, JUKEBOX_SIDE: 135, NOTE_BLOCK: 136, LANTERN_SIDE: 137,
    LANTERN_TOP: 138, CAMPFIRE_LOG: 139, CAMPFIRE_FIRE: 140, CAMPFIRE_ASH: 141,
    OAK_TRAPDOOR: 142, OAK_SIGN: 143, LILY_PAD: 144, BAMBOO_STALK: 145,
    BAMBOO_LEAVES: 146, SOUL_FIRE: 147, JUNGLE_LOG_SIDE: 148,
    JUNGLE_LOG_TOP: 149, JUNGLE_PLANKS: 150, JUNGLE_LEAVES_GRAY: 151,
    MELON_SIDE: 152, MELON_TOP: 153, ACACIA_LOG_SIDE: 154, ACACIA_LOG_TOP: 155,
    ACACIA_PLANKS: 156, ACACIA_LEAVES_GRAY: 157, TERRACOTTA_0: 158,
    TERRACOTTA_1: 159, TERRACOTTA_2: 160, TERRACOTTA_3: 161, TERRACOTTA_4: 162,
    TERRACOTTA_5: 163, TERRACOTTA_6: 164, TERRACOTTA_7: 165, RED_SAND: 166,
    CHERRY_LOG_SIDE: 167, CHERRY_LOG_TOP: 168, CHERRY_PLANKS: 169,
    CHERRY_LEAVES: 170, CRIMSON_NYLIUM_TOP: 171, CRIMSON_NYLIUM_SIDE: 172,
    CRIMSON_STEM_SIDE: 173, CRIMSON_STEM_TOP: 174, CRIMSON_PLANKS: 175,
    CRIMSON_WART_BLOCK: 176, SHROOMLIGHT: 177, WARPED_NYLIUM_TOP: 178,
    WARPED_NYLIUM_SIDE: 179, WARPED_STEM_SIDE: 180, WARPED_STEM_TOP: 181,
    WARPED_PLANKS: 182, WARPED_WART_BLOCK: 183, BASALT_SIDE: 184,
    BASALT_TOP: 185, WOOL_RED: 186, WOOL_BLUE: 187, WOOL_GREEN: 188,
    WOOL_YELLOW: 189, WOOL_BLACK: 190, WOOL_PURPLE: 191, WOOL_CYAN: 192,
    CONCRETE_WHITE: 193, CONCRETE_RED: 194, CONCRETE_BLUE: 195,
    CONCRETE_GREEN: 196, CONCRETE_YELLOW: 197, CONCRETE_BLACK: 198,
    CONCRETE_PURPLE: 199, CONCRETE_CYAN: 200, GOLD_BLOCK: 201, IRON_BLOCK: 202,
    DIAMOND_BLOCK: 203, EMERALD_BLOCK: 204, BELL: 205, HAY_BALE_TOP: 206,
    HAY_BALE_SIDE: 207, PATH_TOP: 208, PATH_SIDE: 209, DEEPSLATE_TOP: 210,
    DEEPSLATE_SIDE: 211, DEEPSLATE_DIAMOND_ORE: 212, DEEPSLATE_EMERALD_ORE: 213,
    MOSS_BLOCK: 214, GLOW_BERRIES_VINE: 215, DRIPLEAF: 216, SPORE_BLOSSOM: 217,
    SMOOTH_BASALT: 218, CALCITE: 219, AMETHYST_BLOCK: 220,
    AMETHYST_CLUSTER: 221, SCULK: 222, SCULK_VEIN: 223, SCULK_SENSOR_TOP: 224,
    SCULK_SENSOR_SIDE: 225, SCULK_SHRIEKER_TOP: 226, SCULK_SHRIEKER_SIDE: 227,
    REINFORCED_DEEPSLATE_TOP: 228, REINFORCED_DEEPSLATE_SIDE: 229,
    SCULK_CATALYST_TOP: 230, SCULK_CATALYST_SIDE: 231, HOPPER_TOP: 232,
    HOPPER_SIDE: 233, OBSERVER_FRONT: 234, OBSERVER_BACK: 235,
    OBSERVER_SIDE: 236, OBSERVER_TOP: 237, DISPENSER_FRONT: 238,
    DROPPER_FRONT: 239, COMPARATOR_TOP: 240, COMPARATOR_SIDE: 241
  };

  var FEATURED_EDITOR_TILES = [
    'GRASS_TOP', 'GRASS_SIDE', 'DIRT', 'STONE', 'COBBLESTONE',
    'OAK_PLANKS', 'OAK_LOG_SIDE', 'OAK_LOG_TOP', 'STONE_BRICKS', 'BRICKS',
    'DIAMOND_ORE', 'GOLD_ORE', 'IRON_ORE', 'COAL_ORE', 'GLOWSTONE',
    'GLASS', 'CRAFTING_TOP', 'CRAFTING_SIDE', 'FURNACE_FRONT', 'TNT_SIDE',
    'OBSIDIAN', 'GOLD_BLOCK', 'DIAMOND_BLOCK', 'EMERALD_BLOCK', 'AMETHYST_BLOCK',
    'BOOKSHELF_SIDE', 'WOOL', 'SAND', 'SNOW', 'ICE'
  ];

  var EDITOR_PALETTE = [
    '#5ea83c', '#3d7a24', '#8b5e3c', '#5c3c24',
    '#8e8e8e', '#5a5a5a', '#c8a165', '#9c733d',
    '#d94338', '#f2c94c', '#3dd6e6', '#2ecc71',
    '#ffffff', '#cfd8dc', '#3b2654', '#1a1a22'
  ];

  // Runtime state
  var _originalAtlasBackup = null;
  var _originalCanvasBackup = null;
  var _activePackId = null;
  var _activePackMeta = null;
  var _changeListeners = [];
  var _modalEl = null;
  var _modalGame = null;
  var _keyHandler = null;

  // ===========================================================================
  // Safe Escaping, Color Validation & Prototype-Safe JSON Helpers
  // ===========================================================================

  function escHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function sanitizeHexColor(raw, fallback) {
    var fb = fallback || '#8b8b8b';
    if (typeof raw !== 'string') return fb;
    var s = raw.trim();
    var len = s.length;
    if (PREVIEW_HEX_RE.test(s) && (len === 4 || len === 5 || len === 7 || len === 9)) {
      return s.toLowerCase();
    }
    return fb;
  }

  function safeJsonParse(raw, fallback) {
    if (typeof raw !== 'string' || !raw.trim()) return fallback;
    try {
      return JSON.parse(raw, function (key, value) {
        if (FORBIDDEN_KEYS[key]) {
          throw new Error('Forbidden key: ' + key);
        }
        return value;
      });
    } catch (_) {
      return fallback;
    }
  }

  function assertNoForbiddenKeys(obj, depth) {
    var d = depth || 0;
    if (d > 24) throw new Error('Payload nesting depth exceeded');
    if (!obj || typeof obj !== 'object') return;
    if (Array.isArray(obj)) {
      for (var i = 0; i < obj.length; i++) assertNoForbiddenKeys(obj[i], d + 1);
      return;
    }
    var keys = Object.keys(obj);
    for (var j = 0; j < keys.length; j++) {
      var k = keys[j];
      if (FORBIDDEN_KEYS[k]) throw new Error('Forbidden object key: ' + k);
      assertNoForbiddenKeys(obj[k], d + 1);
    }
  }

  function getTileIndexMap() {
    var map = Object.create(null);
    var fk = Object.keys(FALLBACK_TEX);
    for (var i = 0; i < fk.length; i++) {
      map[fk[i]] = FALLBACK_TEX[fk[i]];
    }
    if (MC.TEX && typeof MC.TEX === 'object') {
      var tk = Object.keys(MC.TEX);
      for (var j = 0; j < tk.length; j++) {
        if (typeof MC.TEX[tk[j]] === 'number') {
          map[tk[j]] = MC.TEX[tk[j]];
        }
      }
    }
    return map;
  }

  function getAllTileKeys() {
    return Object.keys(getTileIndexMap());
  }

  function clampByte(n) {
    return n < 0 ? 0 : (n > 255 ? 255 : (n | 0));
  }

  function rgbToHex(r, g, b, a) {
    var hex = '#' +
      clampByte(r).toString(16).padStart(2, '0') +
      clampByte(g).toString(16).padStart(2, '0') +
      clampByte(b).toString(16).padStart(2, '0');
    if (a !== undefined && clampByte(a) < 255) {
      hex += clampByte(a).toString(16).padStart(2, '0');
    }
    return hex;
  }

  function hexToRgba(hex) {
    if (hex === null) return [0, 0, 0, 0];
    if (typeof hex !== 'string' || !STRICT_PIXEL_HEX_RE.test(hex)) {
      return null;
    }
    var h = hex.slice(1);
    var r = parseInt(h.slice(0, 2), 16);
    var g = parseInt(h.slice(2, 4), 16);
    var b = parseInt(h.slice(4, 6), 16);
    var a = h.length === 8 ? parseInt(h.slice(6, 8), 16) : 255;
    return [r, g, b, a];
  }

  function getStorage() {
    try {
      if (typeof localStorage !== 'undefined' && localStorage && typeof localStorage.getItem === 'function') {
        return localStorage;
      }
    } catch (_) {}
    return null;
  }

  function decodeBase64Bytes(b64) {
    try {
      if (typeof Buffer !== 'undefined') {
        var b = Buffer.from(b64, 'base64');
        return new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
      }
      if (typeof atob === 'function') {
        var bin = atob(b64);
        var arr = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        return arr;
      }
    } catch (_) {}
    return null;
  }

  function validatePng16x16Uri(uri, tileKey) {
    if (typeof uri !== 'string' || uri.length > 16384) {
      throw new Error('Tile "' + tileKey + '" PNG URI exceeds limit');
    }
    var low = uri.toLowerCase();
    if (low.indexOf('svg') !== -1 || low.indexOf('html') !== -1 || low.indexOf('javascript') !== -1) {
      throw new Error('Tile "' + tileKey + '" rejected: forbidden active content URI');
    }
    var m = PNG_DATA_URI_RE.exec(uri);
    if (!m) {
      throw new Error('Tile "' + tileKey + '" must be a strict data:image/png;base64,... URI');
    }
    var bytes = decodeBase64Bytes(m[1]);
    if (!bytes || bytes.length < 33) {
      throw new Error('Tile "' + tileKey + '" PNG binary malformed');
    }
    var sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    for (var i = 0; i < 8; i++) {
      if (bytes[i] !== sig[i]) throw new Error('Tile "' + tileKey + '" invalid PNG signature');
    }
    var w = ((bytes[16] << 24) | (bytes[17] << 16) | (bytes[18] << 8) | bytes[19]) >>> 0;
    var h = ((bytes[20] << 24) | (bytes[21] << 16) | (bytes[22] << 8) | bytes[23]) >>> 0;
    if (w !== 16 || h !== 16) {
      throw new Error('Tile "' + tileKey + '" PNG must be 16x16 (got ' + w + 'x' + h + ')');
    }
    return uri;
  }

  function normalizeTileToRgba(tileKey, rawTile) {
    if (typeof rawTile === 'string') {
      validatePng16x16Uri(rawTile, tileKey);
      return { kind: 'png', dataUri: rawTile };
    }
    var rgba = new Uint8Array(LAYER_BYTES);
    var flatHex = null;
    if (Array.isArray(rawTile)) {
      if (rawTile.length === 256 && !Array.isArray(rawTile[0])) {
        flatHex = rawTile;
      } else if (rawTile.length === 16 && Array.isArray(rawTile[0])) {
        flatHex = [];
        for (var y = 0; y < 16; y++) {
          if (!Array.isArray(rawTile[y]) || rawTile[y].length !== 16) {
            throw new Error('Tile "' + tileKey + '" must be 16x16');
          }
          for (var x = 0; x < 16; x++) flatHex.push(rawTile[y][x]);
        }
      } else {
        throw new Error('Tile "' + tileKey + '" must be 16x16 (256 pixels)');
      }
    } else if (rawTile && typeof rawTile === 'object') {
      var pal = rawTile.palette;
      var idxs = Array.isArray(rawTile.pixels) ? rawTile.pixels : rawTile.indices;
      if (!Array.isArray(pal) || !Array.isArray(idxs) || idxs.length !== 256) {
        throw new Error('Tile "' + tileKey + '" indexed format invalid');
      }
      flatHex = [];
      for (var k = 0; k < 256; k++) {
        var pi = idxs[k];
        if (!Number.isInteger(pi) || pi < 0 || pi >= pal.length) {
          throw new Error('Tile "' + tileKey + '" palette index out of range');
        }
        flatHex.push(pal[pi]);
      }
    } else {
      throw new Error('Tile "' + tileKey + '" unsupported format');
    }

    for (var i = 0; i < 256; i++) {
      var c = hexToRgba(flatHex[i]);
      if (!c) {
        throw new Error('Tile "' + tileKey + '" invalid pixel hex at index ' + i);
      }
      var off = i * 4;
      rgba[off] = c[0];
      rgba[off + 1] = c[1];
      rgba[off + 2] = c[2];
      rgba[off + 3] = c[3];
    }
    return { kind: 'rgba', rgba: rgba };
  }

  function validateResourcePack(packObj) {
    assertNoForbiddenKeys(packObj, 0);
    if (!packObj || typeof packObj !== 'object' || Array.isArray(packObj)) {
      throw new Error('Resource pack must be an object');
    }
    var payload = (packObj.payload && typeof packObj.payload === 'object') ? packObj.payload : packObj;
    var tiles = payload.tiles;
    if (!tiles || typeof tiles !== 'object' || Array.isArray(tiles)) {
      throw new Error('Resource pack is missing tiles map');
    }
    var tileMap = getTileIndexMap();
    var keys = Object.keys(tiles);
    if (keys.length === 0) throw new Error('Resource pack has no tile overrides');
    if (keys.length > MAX_TILES_PER_PACK) throw new Error('Resource pack exceeds 128 tile limit');

    var decoded = [];
    for (var i = 0; i < keys.length; i++) {
      var rawKey = keys[i];
      if (FORBIDDEN_KEYS[rawKey]) throw new Error('Forbidden tile key: ' + rawKey);
      var key = String(rawKey).trim().toUpperCase();
      if (tileMap[key] === undefined) {
        throw new Error('Unknown tile key: ' + rawKey);
      }
      var parsed = normalizeTileToRgba(key, tiles[rawKey]);
      decoded.push({
        key: key,
        layer: tileMap[key],
        kind: parsed.kind,
        rgba: parsed.rgba || null,
        dataUri: parsed.dataUri || null
      });
    }
    return decoded;
  }

  // ===========================================================================
  // Procedural 16x16 Built-in Starter Packs (Classic Crisp, Warm Faithful, High Contrast)
  // ===========================================================================

  function tileHash(x, y, seed) {
    var h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h = h ^ (h >>> 16);
    return (h >>> 0) / 4294967296;
  }

  function makeTile(fn) {
    var out = new Array(256);
    for (var y = 0; y < 16; y++) {
      for (var x = 0; x < 16; x++) {
        out[y * 16 + x] = fn(x, y);
      }
    }
    return out;
  }

  function mixRgb(a, b, t) {
    return [
      a[0] + (b[0] - a[0]) * t,
      a[1] + (b[1] - a[1]) * t,
      a[2] + (b[2] - a[2]) * t
    ];
  }

  function jitterHex(rgb, amount, x, y, seed, alpha) {
    var j = (tileHash(x, y, seed) - 0.5) * amount;
    return rgbToHex(rgb[0] + j, rgb[1] + j, rgb[2] + j, alpha);
  }

  function buildStarterPackTiles(style) {
    var isWarm = style === 'warm';
    var isHC = style === 'hc';
    var seedBase = isWarm ? 300 : (isHC ? 600 : 100);

    var grassHi = isWarm ? [136, 178, 62] : (isHC ? [66, 224, 72] : [98, 206, 74]);
    var grassLo = isWarm ? [92, 134, 42] : (isHC ? [38, 168, 44] : [64, 152, 48]);
    var dirtBase = isWarm ? [148, 98, 62] : (isHC ? [116, 76, 46] : [132, 92, 62]);
    var stoneBase = isWarm ? [146, 136, 122] : (isHC ? [138, 144, 152] : [128, 132, 138]);
    var plankA = isWarm ? [196, 146, 82] : (isHC ? [204, 158, 92] : [176, 140, 86]);
    var plankSeam = isWarm ? [118, 76, 36] : (isHC ? [52, 34, 16] : [96, 68, 36]);
    var brickBase = isWarm ? [178, 86, 58] : (isHC ? [196, 56, 48] : [156, 74, 58]);
    var mortarCol = isWarm ? [216, 198, 174] : (isHC ? [238, 238, 242] : [192, 188, 180]);

    var tiles = {};

    tiles.GRASS_TOP = makeTile(function (x, y) {
      var n = tileHash(x, y, seedBase + 1);
      if (isHC && (x === 0 || y === 0 || x === 15 || y === 15)) return rgbToHex(grassLo[0] - 18, grassLo[1] - 24, grassLo[2] - 12);
      var c = mixRgb(grassLo, grassHi, isHC ? (n > 0.55 ? 0.85 : 0.25) : n);
      return rgbToHex(c[0], c[1], c[2]);
    });

    tiles.GRASS_TOP_GRAY = makeTile(function (x, y) {
      var n = tileHash(x, y, seedBase + 2);
      var v = isHC ? (n > 0.5 ? 216 : 164) : (165 + n * 58);
      if (isHC && (x === 0 || y === 0 || x === 15 || y === 15)) v = 132;
      return rgbToHex(v, v, v);
    });

    tiles.DIRT = makeTile(function (x, y) {
      var n = tileHash(x, y, seedBase + 3);
      var amt = isHC ? 16 : 30;
      var c = [dirtBase[0], dirtBase[1], dirtBase[2]];
      if (!isHC && n > 0.88) { c[0] += 26; c[1] += 22; c[2] += 18; }
      else if (n < 0.12) { c[0] -= 22; c[1] -= 18; c[2] -= 14; }
      return jitterHex(c, amt, x, y, seedBase + 4);
    });

    tiles.GRASS_SIDE = makeTile(function (x, y) {
      var fringe = 3 + ((x * 7 + (isWarm ? 1 : 3)) % 3);
      if (y < fringe) {
        var t = tileHash(x, y, seedBase + 5);
        var gc = mixRgb(grassLo, grassHi, t);
        return rgbToHex(gc[0], gc[1], gc[2]);
      }
      if (isHC && y === fringe) return rgbToHex(54, 42, 26);
      return jitterHex(dirtBase, isHC ? 14 : 28, x, y, seedBase + 6);
    });

    tiles.STONE = makeTile(function (x, y) {
      var band = tileHash(x >> 2, y >> 1, seedBase + 7);
      var fine = tileHash(x, y, seedBase + 8);
      var v = isHC ? ((band > 0.5 ? 10 : -8) + (x === 0 || y === 0 ? -18 : 0)) : ((band - 0.5) * 20 + (fine - 0.5) * 16);
      return rgbToHex(stoneBase[0] + v, stoneBase[1] + v, stoneBase[2] + v);
    });

    tiles.COBBLESTONE = makeTile(function (x, y) {
      var seam = (y % 4 === 0) || ((x + (y >> 2) * 3) % 5 === 0);
      if (seam) {
        var dark = isHC ? 42 : 68;
        return rgbToHex(dark, dark, dark + 2);
      }
      var n = tileHash(x >> 1, y >> 1, seedBase + 9);
      var v = (n - 0.5) * (isHC ? 18 : 34);
      if (y % 4 === 1) v += 16;
      return rgbToHex(stoneBase[0] + v, stoneBase[1] + v, stoneBase[2] + v);
    });

    tiles.STONE_BRICKS = makeTile(function (x, y) {
      var isMortar = (y === 0 || y === 8) || (y < 8 ? x === 0 : x === 8);
      if (isMortar) return isHC ? '#2e3238' : '#585c62';
      var hi = (y === 1 || y === 9) ? 18 : ((y === 7 || y === 15) ? -14 : 0);
      var j = (tileHash(x, y, seedBase + 10) - 0.5) * (isHC ? 10 : 18);
      return rgbToHex(stoneBase[0] + hi + j, stoneBase[1] + hi + j, stoneBase[2] + hi + j);
    });

    tiles.OAK_PLANKS = makeTile(function (x, y) {
      var row = y >> 2;
      var ry = y & 3;
      var seams = [4, 12, 7, 15];
      if (ry === 3 || x === seams[row]) return rgbToHex(plankSeam[0], plankSeam[1], plankSeam[2]);
      var hi = ry === 0 ? 18 : 0;
      var grain = (tileHash(x >> 1, y, seedBase + 11) - 0.5) * (isHC ? 10 : 20);
      return rgbToHex(plankA[0] + hi + grain, plankA[1] + hi + grain, plankA[2] + hi + grain);
    });

    tiles.OAK_LOG_SIDE = makeTile(function (x, y) {
      var barkA = isWarm ? [116, 82, 46] : (isHC ? [94, 66, 36] : [104, 78, 46]);
      var barkB = isWarm ? [74, 48, 24] : (isHC ? [46, 30, 14] : [62, 44, 24]);
      var ridge = (x % 4 === 0) ? 0.15 : ((x % 4 === 2) ? 0.85 : 0.5);
      var n = tileHash(x, y >> 1, seedBase + 12);
      var c = mixRgb(barkB, barkA, Math.max(0, Math.min(1, ridge * 0.7 + n * 0.3)));
      return rgbToHex(c[0], c[1], c[2]);
    });

    tiles.BRICKS = makeTile(function (x, y) {
      var isMortar = (y % 4 === 3) || ((x + (y >> 2) * 4) % 8 === 0);
      if (isMortar) return rgbToHex(mortarCol[0], mortarCol[1], mortarCol[2]);
      var j = (tileHash(x, y, seedBase + 13) - 0.5) * (isHC ? 12 : 24);
      var hi = (y % 4 === 0) ? 14 : 0;
      return rgbToHex(brickBase[0] + hi + j, brickBase[1] + hi + j, brickBase[2] + hi + j);
    });

    function makeOre(mainCol, hiCol, borderHex, seedOff) {
      var specks = [
        [3, 3], [4, 3], [4, 4], [10, 2], [11, 2], [11, 3],
        [2, 9], [3, 9], [3, 10], [7, 7], [8, 7], [8, 8],
        [11, 11], [12, 11], [12, 12], [6, 13], [7, 13]
      ];
      var set = Object.create(null);
      for (var i = 0; i < specks.length; i++) set[specks[i][0] + ',' + specks[i][1]] = i;
      return makeTile(function (x, y) {
        if (isHC && (x === 0 || y === 0 || x === 15 || y === 15)) return borderHex;
        var k = x + ',' + y;
        if (set[k] !== undefined) {
          var c = (set[k] % 3 === 0) ? hiCol : mainCol;
          return rgbToHex(c[0], c[1], c[2]);
        }
        var j = (tileHash(x, y, seedBase + seedOff) - 0.5) * (isHC ? 12 : 22);
        return rgbToHex(stoneBase[0] + j, stoneBase[1] + j, stoneBase[2] + j);
      });
    }

    tiles.DIAMOND_ORE = makeOre(
      isWarm ? [72, 224, 212] : (isHC ? [0, 245, 255] : [64, 232, 236]),
      [200, 255, 255],
      '#00e5ff',
      20
    );
    tiles.GOLD_ORE = makeOre(
      isWarm ? [255, 198, 42] : (isHC ? [255, 226, 20] : [248, 210, 56]),
      [255, 248, 160],
      '#ffd600',
      21
    );
    tiles.IRON_ORE = makeOre(
      isWarm ? [226, 186, 152] : (isHC ? [245, 218, 190] : [216, 178, 146]),
      [248, 232, 212],
      '#f5cfa0',
      22
    );

    tiles.GLOWSTONE = makeTile(function (x, y) {
      var border = (x === 0 || y === 0 || x === 15 || y === 15 || (x === 7 && y % 3 === 0) || (y === 8 && x % 3 === 0));
      if (border) return isWarm ? '#8c5318' : (isHC ? '#6e3a08' : '#9c6828');
      var n = tileHash(x >> 1, y >> 1, seedBase + 25);
      var c = n > 0.55
        ? (isWarm ? [255, 236, 154] : [255, 246, 186])
        : (isWarm ? [242, 180, 68] : [238, 194, 84]);
      return rgbToHex(c[0], c[1], c[2]);
    });

    tiles.GLASS = makeTile(function (x, y) {
      var edge = (x === 0 || y === 0 || x === 15 || y === 15);
      if (edge) return isWarm ? '#d4c8a8' : (isHC ? '#ffffff' : '#b8e4f0');
      var shine = (x === 2 && y === 2) || (x === 3 && y === 2) || (x === 2 && y === 3) || (x === 13 && y === 13);
      if (shine) return '#ffffffcc';
      return null;
    });

    tiles.TNT_SIDE = makeTile(function (x, y) {
      if (y >= 5 && y <= 10) {
        var letter = (y === 6 && ((x >= 2 && x <= 4) || x === 6 || x === 9 || (x >= 11 && x <= 13))) ||
          (y >= 7 && y <= 9 && (x === 3 || x === 6 || x === 9 || x === 12 || (y === 7 && x === 7) || (y === 8 && x === 8)));
        return letter ? '#181818' : '#f2f2f2';
      }
      var stripe = (x % 4 === 0) ? -22 : 0;
      var red = isHC ? 236 : (isWarm ? 196 : 210);
      return rgbToHex(red + stripe, 42, 34);
    });

    return tiles;
  }

  var BUILTIN_PACKS = [
    {
      id: 'builtin_classic_crisp',
      kind: 'resource_pack',
      builtin: true,
      name: 'Classic Crisp',
      version: '1.0.0',
      authorName: 'OpenVoxel Core',
      description: 'Sharp alpha-inspired emerald grass, beveled stone bricks, crisp oak seams, and sparkling ores.',
      previewColors: ['#62ce4a', '#845c3e', '#80848a', '#b08c56', '#40e8ec', '#d22a22'],
      likes: 128,
      downloads: 420,
      remixCount: 3,
      tileCount: 16,
      payload: { format: 'openvoxel_resource_pack_v1', tileSize: 16, tiles: buildStarterPackTiles('classic') }
    },
    {
      id: 'builtin_warm_faithful',
      kind: 'resource_pack',
      builtin: true,
      name: 'Warm Faithful',
      version: '1.0.0',
      authorName: 'OpenVoxel Core',
      description: 'Cozy golden-hour palette with sunlit olive grass, honeyed cedar planks, warm terracotta, and amber glowstone.',
      previewColors: ['#88b23e', '#94623e', '#92887a', '#c49252', '#b2563a', '#f2b444'],
      likes: 96,
      downloads: 315,
      remixCount: 2,
      tileCount: 16,
      payload: { format: 'openvoxel_resource_pack_v1', tileSize: 16, tiles: buildStarterPackTiles('warm') }
    },
    {
      id: 'builtin_high_contrast',
      kind: 'resource_pack',
      builtin: true,
      name: 'High Contrast',
      version: '1.0.0',
      authorName: 'OpenVoxel Core',
      description: 'Accessibility & PvP clarity pack with framed high-visibility ores, clean borders, and crystal-clear glass.',
      previewColors: ['#42e048', '#744c2e', '#8a9098', '#cc9e5c', '#00f5ff', '#ffd600'],
      likes: 112,
      downloads: 388,
      remixCount: 4,
      tileCount: 16,
      payload: { format: 'openvoxel_resource_pack_v1', tileSize: 16, tiles: buildStarterPackTiles('hc') }
    }
  ];

  function buildWatchtowerSchematic() {
    var palette = ['COBBLESTONE', 'STONE_BRICKS', 'OAK_PLANKS', 'OAK_LOG', 'GLASS', 'LANTERN'];
    var voxels = [];
    for (var x = 0; x < 5; x++) {
      for (var z = 0; z < 5; z++) {
        voxels.push([x, 0, z, 0]);
      }
    }
    for (var y = 1; y <= 5; y++) {
      for (var x2 = 0; x2 < 5; x2++) {
        for (var z2 = 0; z2 < 5; z2++) {
          var isWall = x2 === 0 || x2 === 4 || z2 === 0 || z2 === 4;
          if (!isWall) continue;
          if (z2 === 4 && x2 === 2 && y <= 2) continue; // doorway
          var isCorner = (x2 === 0 || x2 === 4) && (z2 === 0 || z2 === 4);
          var isWindow = y === 3 && (x2 === 2 || z2 === 2);
          voxels.push([x2, y, z2, isCorner ? 3 : (isWindow ? 4 : 1)]);
        }
      }
    }
    for (var fx = 1; fx <= 3; fx++) {
      for (var fz = 1; fz <= 3; fz++) {
        voxels.push([fx, 6, fz, 2]);
      }
    }
    var crenellations = [[0, 0], [2, 0], [4, 0], [0, 2], [4, 2], [0, 4], [2, 4], [4, 4]];
    for (var c = 0; c < crenellations.length; c++) {
      voxels.push([crenellations[c][0], 6, crenellations[c][1], 1]);
    }
    voxels.push([0, 7, 0, 5], [4, 7, 0, 5], [0, 7, 4, 5], [4, 7, 4, 5]);
    return { size: [5, 8, 5], palette: palette, voxels: voxels };
  }

  function buildCottageSchematic() {
    var palette = ['COBBLESTONE', 'OAK_PLANKS', 'OAK_LOG', 'GLASS', 'BRICKS', 'LANTERN'];
    var voxels = [];
    for (var x = 0; x < 7; x++) {
      for (var z = 0; z < 7; z++) {
        voxels.push([x, 0, z, 0]);
      }
    }
    for (var y = 1; y <= 3; y++) {
      for (var wx = 0; wx < 7; wx++) {
        for (var wz = 0; wz < 7; wz++) {
          var edge = wx === 0 || wx === 6 || wz === 0 || wz === 6;
          if (!edge) continue;
          if (wz === 6 && wx === 3 && y <= 2) continue;
          var corner = (wx === 0 || wx === 6) && (wz === 0 || wz === 6);
          var win = y === 2 && ((wz === 6 && (wx === 1 || wx === 5)) || (wx === 0 && wz === 3) || (wx === 6 && wz === 3));
          voxels.push([wx, y, wz, corner ? 2 : (win ? 3 : 1)]);
        }
      }
    }
    for (var rx = 0; rx < 7; rx++) {
      for (var rz = 0; rz < 7; rz++) {
        voxels.push([rx, 4, rz, 4]);
      }
    }
    for (var rx2 = 1; rx2 <= 5; rx2++) {
      for (var rz2 = 1; rz2 <= 5; rz2++) {
        voxels.push([rx2, 5, rz2, 4]);
      }
    }
    voxels.push([3, 3, 5, 5]);
    return { size: [7, 6, 7], palette: palette, voxels: voxels };
  }

  var BUILTIN_SCHEMATICS = [
    {
      id: 'builtin_schem_watchtower',
      kind: 'schematic',
      builtin: true,
      name: 'Oak & Cobble Watchtower',
      version: '1.0.0',
      authorName: 'OpenVoxel Builders',
      description: 'Compact 5x8x5 lookout tower with timber corners, glass arrow slits, and corner lanterns.',
      previewColors: ['#6e6e6e', '#7a7a7a', '#a88652', '#a8e0f0', '#f0a838'],
      likes: 74,
      downloads: 230,
      remixCount: 1,
      tileCount: 110,
      preview: { colors: ['#6e6e6e', '#7a7a7a', '#a88652', '#a8e0f0', '#f0a838'], size: [5, 8, 5], voxelCount: 110 },
      payload: buildWatchtowerSchematic()
    },
    {
      id: 'builtin_schem_cottage',
      kind: 'schematic',
      builtin: true,
      name: 'Warm Brick Cottage',
      version: '1.0.0',
      authorName: 'OpenVoxel Builders',
      description: 'Cozy 7x6x7 starter cabin with cobblestone base, oak beams, bright windows, and pitched brick roof.',
      previewColors: ['#6e6e6e', '#a88652', '#6c5232', '#9a4f3b', '#f0a838'],
      likes: 88,
      downloads: 295,
      remixCount: 2,
      tileCount: 190,
      preview: { colors: ['#6e6e6e', '#a88652', '#6c5232', '#9a4f3b', '#f0a838'], size: [7, 6, 7], voxelCount: 190 },
      payload: buildCottageSchematic()
    }
  ];

  // ===========================================================================
  // Live Atlas Hot-Swapping & Lossless Backup / Reset
  // ===========================================================================

  function getAtlasPixelBuffer() {
    if (MC.Textures && typeof MC.Textures.getAtlasPixels === 'function') {
      return MC.Textures.getAtlasPixels();
    }
    return null;
  }

  function getAtlasCanvasTarget() {
    if (!MC.Textures) return null;
    if (MC.Textures.atlasCanvas && typeof MC.Textures.atlasCanvas.getContext === 'function') {
      return MC.Textures.atlasCanvas;
    }
    if (MC.Textures.canvas && typeof MC.Textures.canvas.getContext === 'function') {
      return MC.Textures.canvas;
    }
    return null;
  }

  function ensureOriginalAtlasBackup() {
    var atlas = getAtlasPixelBuffer();
    if (atlas && !_originalAtlasBackup) {
      _originalAtlasBackup = new Uint8Array(atlas.length);
      _originalAtlasBackup.set(atlas);
    }
    var canvas = getAtlasCanvasTarget();
    if (canvas && !_originalCanvasBackup) {
      try {
        var ctx = canvas.getContext('2d');
        if (ctx && typeof ctx.getImageData === 'function') {
          _originalCanvasBackup = ctx.getImageData(0, 0, canvas.width, canvas.height);
        }
      } catch (_) {}
    }
  }

  function writeTileToCanvasAtlas(canvas, layer, rgba) {
    if (!canvas || typeof canvas.getContext !== 'function') return;
    try {
      var ctx = canvas.getContext('2d');
      if (!ctx || typeof ctx.createImageData !== 'function') return;
      var cols = Math.max(1, Math.floor((canvas.width || 256) / TILE_SIZE));
      var tx = (layer % cols) * TILE_SIZE;
      var ty = Math.floor(layer / cols) * TILE_SIZE;
      var img = ctx.createImageData(TILE_SIZE, TILE_SIZE);
      img.data.set(rgba);
      ctx.putImageData(img, tx, ty);
    } catch (_) {}
  }

  function uploadAtlasToRenderer(game) {
    if (!game || !game.renderer || !game.renderer.gl) return false;
    var gl = game.renderer.gl;
    var atlas = getAtlasPixelBuffer();
    var layerCount = (MC.Textures && (MC.Textures.LAYER_COUNT || MC.Textures.TEX_COUNT)) || 256;

    if (atlas && game.renderer.texArray && typeof gl.texSubImage3D === 'function') {
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, game.renderer.texArray);
      if (typeof gl.pixelStorei === 'function') {
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      }
      gl.texSubImage3D(
        gl.TEXTURE_2D_ARRAY,
        0,
        0,
        0,
        0,
        TILE_SIZE,
        TILE_SIZE,
        Math.min(layerCount, Math.floor(atlas.length / LAYER_BYTES)),
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        atlas
      );
      if (typeof gl.generateMipmap === 'function') {
        gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
      }
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
      return true;
    }

    if (MC.Textures && typeof MC.Textures.buildTextureArray === 'function') {
      var oldTex = game.renderer.texArray;
      game.renderer.texArray = MC.Textures.buildTextureArray(gl);
      if (oldTex && typeof gl.deleteTexture === 'function') {
        try { gl.deleteTexture(oldTex); } catch (_) {}
      }
      return true;
    }

    var canvas = getAtlasCanvasTarget();
    if (canvas && game.renderer.atlasTexture && typeof gl.texImage2D === 'function') {
      gl.bindTexture(gl.TEXTURE_2D, game.renderer.atlasTexture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
      gl.bindTexture(gl.TEXTURE_2D, null);
      return true;
    }

    return false;
  }

  function notifyPackListeners() {
    var list = _changeListeners.slice();
    for (var i = 0; i < list.length; i++) {
      try {
        list[i]({ activePackId: _activePackId, pack: _activePackMeta });
      } catch (_) {}
    }
  }

  function persistActivePack(pack) {
    var store = getStorage();
    if (!store) return;
    try {
      if (!pack) {
        store.removeItem(STORAGE_ACTIVE_ID_KEY);
        store.removeItem(STORAGE_ACTIVE_DATA_KEY);
      } else if (!pack.builtin) {
        var serialized = JSON.stringify({
          id: pack.id || 'custom_pack',
          name: pack.name || 'Custom Pack',
          version: pack.version || '1.0.0',
          authorName: pack.authorName || '',
          previewColors: pack.previewColors || [],
          payload: pack.payload || { tiles: pack.tiles || {} }
        });
        if (serialized.length < 512 * 1024) {
          // Write payload data before ID pointer so quota failure never leaves a dangling ID
          store.setItem(STORAGE_ACTIVE_DATA_KEY, serialized);
          store.setItem(STORAGE_ACTIVE_ID_KEY, String(pack.id || 'custom_pack'));
        } else {
          store.removeItem(STORAGE_ACTIVE_ID_KEY);
          store.removeItem(STORAGE_ACTIVE_DATA_KEY);
        }
      } else {
        store.removeItem(STORAGE_ACTIVE_DATA_KEY);
        store.setItem(STORAGE_ACTIVE_ID_KEY, String(pack.id || 'custom_pack'));
      }
    } catch (_) {
      try {
        store.removeItem(STORAGE_ACTIVE_ID_KEY);
        store.removeItem(STORAGE_ACTIVE_DATA_KEY);
      } catch (_e) {}
    }
  }

  function decodePngDataUriAsync(dataUri, callback) {
    if (typeof Image === 'undefined' || typeof document === 'undefined') {
      callback(null);
      return;
    }
    var img = new Image();
    img.onload = function () {
      try {
        if (img.width !== TILE_SIZE || img.height !== TILE_SIZE) {
          callback(null);
          return;
        }
        var c = document.createElement('canvas');
        c.width = TILE_SIZE;
        c.height = TILE_SIZE;
        var ctx = c.getContext('2d');
        ctx.clearRect(0, 0, TILE_SIZE, TILE_SIZE);
        ctx.drawImage(img, 0, 0, TILE_SIZE, TILE_SIZE);
        var data = ctx.getImageData(0, 0, TILE_SIZE, TILE_SIZE).data;
        callback(new Uint8Array(data));
      } catch (_) {
        callback(null);
      }
    };
    img.onerror = function () { callback(null); };
    img.src = dataUri;
  }

  function applyResourcePack(pack, game) {
    var decodedTiles = validateResourcePack(pack);
    ensureOriginalAtlasBackup();

    var atlas = getAtlasPixelBuffer();
    var canvas = getAtlasCanvasTarget();

    // Restore baseline before applying so prior pack overrides do not bleed through
    if (atlas && _originalAtlasBackup) {
      atlas.set(_originalAtlasBackup);
    }
    if (canvas && _originalCanvasBackup) {
      try { canvas.getContext('2d').putImageData(_originalCanvasBackup, 0, 0); } catch (_) {}
    }

    var appliedKeys = [];
    var pngPending = [];

    for (var i = 0; i < decodedTiles.length; i++) {
      var tile = decodedTiles[i];
      appliedKeys.push(tile.key);
      if (tile.kind === 'rgba' && tile.rgba) {
        if (atlas && (tile.layer + 1) * LAYER_BYTES <= atlas.length) {
          atlas.set(tile.rgba, tile.layer * LAYER_BYTES);
        }
        if (canvas) {
          writeTileToCanvasAtlas(canvas, tile.layer, tile.rgba);
        }
      } else if (tile.kind === 'png' && tile.dataUri) {
        pngPending.push(tile);
      }
    }

    var uploaded = uploadAtlasToRenderer(game);

    // Handle any PNG data-URI tiles asynchronously in browser environments
    if (pngPending.length > 0 && typeof Image !== 'undefined' && typeof document !== 'undefined') {
      var remaining = pngPending.length;
      for (var p = 0; p < pngPending.length; p++) {
        (function (t) {
          decodePngDataUriAsync(t.dataUri, function (rgba) {
            if (rgba) {
              var curAtlas = getAtlasPixelBuffer();
              if (curAtlas && (t.layer + 1) * LAYER_BYTES <= curAtlas.length) {
                curAtlas.set(rgba, t.layer * LAYER_BYTES);
              }
              if (canvas) writeTileToCanvasAtlas(canvas, t.layer, rgba);
            }
            remaining--;
            if (remaining === 0) {
              uploadAtlasToRenderer(game);
              notifyPackListeners();
            }
          });
        })(pngPending[p]);
      }
    }

    _activePackId = String(pack.id || 'custom_pack');
    _activePackMeta = {
      id: _activePackId,
      name: String(pack.name || 'Custom Resource Pack'),
      version: String(pack.version || '1.0.0'),
      authorName: String(pack.authorName || ''),
      tileCount: appliedKeys.length
    };
    persistActivePack(pack);
    notifyPackListeners();

    return {
      ok: true,
      id: _activePackId,
      name: _activePackMeta.name,
      appliedTiles: appliedKeys,
      uploadedToGpu: uploaded
    };
  }

  function resetResourcePack(game) {
    var atlas = getAtlasPixelBuffer();
    var canvas = getAtlasCanvasTarget();
    var restored = false;

    if (atlas && _originalAtlasBackup) {
      atlas.set(_originalAtlasBackup);
      restored = true;
    }
    if (canvas && _originalCanvasBackup) {
      try {
        canvas.getContext('2d').putImageData(_originalCanvasBackup, 0, 0);
        restored = true;
      } catch (_) {}
    }

    var uploaded = uploadAtlasToRenderer(game);
    _activePackId = null;
    _activePackMeta = null;
    persistActivePack(null);
    notifyPackListeners();

    return {
      ok: true,
      restored: restored,
      uploadedToGpu: uploaded
    };
  }

  function restoreSavedPack(game) {
    var store = getStorage();
    if (!store) return null;
    try {
      var savedId = store.getItem(STORAGE_ACTIVE_ID_KEY);
      if (!savedId) return null;
      for (var i = 0; i < BUILTIN_PACKS.length; i++) {
        if (BUILTIN_PACKS[i].id === savedId) {
          return applyResourcePack(BUILTIN_PACKS[i], game);
        }
      }
      var rawData = store.getItem(STORAGE_ACTIVE_DATA_KEY);
      if (rawData) {
        var parsed = safeJsonParse(rawData, null);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return applyResourcePack(parsed, game);
        }
      }
      // Clear orphaned or corrupted saved pack entry so future boots don't repeatedly fail
      try {
        store.removeItem(STORAGE_ACTIVE_ID_KEY);
        store.removeItem(STORAGE_ACTIVE_DATA_KEY);
      } catch (_e) {}
    } catch (_) {
      try {
        store.removeItem(STORAGE_ACTIVE_ID_KEY);
        store.removeItem(STORAGE_ACTIVE_DATA_KEY);
      } catch (_e2) {}
    }
    return null;
  }

  // ===========================================================================
  // Schematic <-> OpenVoxel Blueprint Conversion Helpers
  // ===========================================================================

  function schematicToBlueprint(pack) {
    var payload = (pack && pack.payload) ? pack.payload : pack;
    if (!payload || !Array.isArray(payload.size) || !Array.isArray(payload.palette)) {
      throw new Error('Invalid schematic payload');
    }
    var voxels = Array.isArray(payload.voxels) ? payload.voxels : (Array.isArray(payload.blocks) ? payload.blocks : []);
    return {
      version: 1,
      id: String((pack && pack.id) || 'schematic'),
      name: String((pack && pack.name) || 'Community Schematic').slice(0, 64),
      author: String((pack && pack.authorName) || 'Builder').slice(0, 48),
      description: String((pack && pack.description) || '').slice(0, 160),
      size: payload.size.slice(0, 3),
      palette: payload.palette.slice(),
      blocks: voxels.map(function (v) { return v.slice(); })
    };
  }

  function blueprintToSchematic(bp) {
    if (!bp || !Array.isArray(bp.size) || !Array.isArray(bp.palette)) {
      throw new Error('Invalid blueprint');
    }
    var voxels = Array.isArray(bp.blocks) ? bp.blocks : (Array.isArray(bp.voxels) ? bp.voxels : []);
    return {
      size: bp.size.slice(0, 3),
      palette: bp.palette.slice(),
      voxels: voxels.map(function (v) { return v.slice(); })
    };
  }

  // ===========================================================================
  // Backend API Client (/api/packs)
  // ===========================================================================

  function getAuthToken() {
    if (MC.Platform && typeof MC.Platform.getToken === 'function') {
      return MC.Platform.getToken() || '';
    }
    return '';
  }

  function getCurrentUser() {
    if (MC.Platform && typeof MC.Platform.getUser === 'function') {
      return MC.Platform.getUser() || null;
    }
    return null;
  }

  function apiCall(url, opts) {
    var fetchFn = (typeof fetch === 'function') ? fetch : null;
    if (!fetchFn) {
      return Promise.resolve({ ok: false, networkError: true, status: 0, error: 'fetch unavailable' });
    }
    var cfg = opts || {};
    var headers = { 'Accept': 'application/json' };
    if (cfg.body !== undefined) headers['Content-Type'] = 'application/json';
    var token = getAuthToken();
    if (token) headers['Authorization'] = 'Bearer ' + token;

    return Promise.resolve().then(function () {
      return fetchFn(url, {
        method: cfg.method || 'GET',
        headers: headers,
        credentials: 'same-origin',
        body: cfg.body !== undefined ? JSON.stringify(cfg.body) : undefined
      });
    }).then(function (resp) {
      var status = resp ? resp.status : 0;
      return resp.text().then(function (txt) {
        var data = safeJsonParse(txt, null);
        if (!data || typeof data !== 'object' || Array.isArray(data)) {
          return { ok: false, status: status, networkError: status >= 500 || status === 0, error: 'Invalid server response' };
        }
        var out = Object.assign({ status: status }, data);
        if (status === 503 || status === 502 || status === 504) out.networkError = true;
        if (status >= 400 && out.ok !== false) out.ok = false;
        return out;
      }).catch(function () {
        return { ok: false, status: status, networkError: true, error: 'Failed to read server response' };
      });
    }).catch(function () {
      return { ok: false, status: 0, networkError: true, error: 'Offline or server unreachable' };
    });
  }

  function apiFetchPacks(params) {
    var p = params || {};
    var qs = [];
    if (p.kind) qs.push('kind=' + encodeURIComponent(p.kind));
    if (p.sort) qs.push('sort=' + encodeURIComponent(p.sort));
    if (p.q) qs.push('q=' + encodeURIComponent(p.q));
    if (p.remixesOf) qs.push('remixesOf=' + encodeURIComponent(p.remixesOf));
    if (p.limit) qs.push('limit=' + encodeURIComponent(String(p.limit)));
    if (p.offset) qs.push('offset=' + encodeURIComponent(String(p.offset)));
    var url = API_ENDPOINT + (qs.length ? ('?' + qs.join('&')) : '');
    return apiCall(url, { method: 'GET' });
  }

  function apiGetPack(id) {
    return apiCall(API_ENDPOINT + '?id=' + encodeURIComponent(String(id || '')), { method: 'GET' });
  }

  function apiPublishPack(payload) {
    return apiCall(API_ENDPOINT, { method: 'POST', body: Object.assign({ action: 'publish' }, payload) });
  }

  function apiToggleLike(id) {
    return apiCall(API_ENDPOINT, { method: 'POST', body: { action: 'like', id: String(id || '') } });
  }

  function apiDeletePack(id) {
    return apiCall(API_ENDPOINT + '?id=' + encodeURIComponent(String(id || '')), { method: 'DELETE' });
  }

  // ===========================================================================
  // Safe Card HTML Renderer (strictly escaped & color-validated)
  // ===========================================================================

  function renderPackCardHtml(item, opts) {
    var cfg = opts || {};
    var isActive = Boolean(cfg.isActive);
    var canDelete = Boolean(cfg.canDelete);
    var isSchem = item.kind === 'schematic';
    var colors = Array.isArray(item.previewColors)
      ? item.previewColors
      : (item.preview && Array.isArray(item.preview.colors) ? item.preview.colors : []);

    var swatchesHtml = '';
    var maxSwatches = Math.min(8, colors.length);
    for (var i = 0; i < maxSwatches; i++) {
      var safeCol = sanitizeHexColor(colors[i], '#8b8b8b');
      swatchesHtml += '<span class="ovp-swatch" style="background:' + safeCol + ';"></span>';
    }

    var safeId = escHtml(item.id || '');
    var safeName = escHtml(item.name || 'Untitled');
    var safeVer = escHtml(item.version || '1.0.0');
    var safeAuthor = escHtml(item.authorName || 'Anonymous');
    var safeDesc = escHtml(item.description || '');
    var safeParent = item.parentId ? escHtml(item.parentId) : '';

    var sizeBadge = '';
    if (isSchem && item.preview && Array.isArray(item.preview.size) && item.preview.size.length === 3) {
      sizeBadge = '<span class="ovp-pill">' +
        Number(item.preview.size[0]) + 'x' + Number(item.preview.size[1]) + 'x' + Number(item.preview.size[2]) +
        '</span>';
    } else if (!isSchem) {
      sizeBadge = '<span class="ovp-pill">' + (Number(item.tileCount) || 0) + ' tiles</span>';
    }

    var badgeHtml = item.builtin ? '<span class="ovp-pill ovp-pill-builtin">STARTER</span>' : '';
    if (isActive) badgeHtml += '<span class="ovp-pill ovp-pill-active">ACTIVE</span>';
    if (safeParent) badgeHtml += '<span class="ovp-pill ovp-pill-remix">REMIX</span>';

    var remixCount = Number(item.remixCount) || 0;
    var downloads = Number(item.downloads) || 0;
    var likes = Number(item.likes) || 0;

    return (
      '<div class="ovp-card' + (isActive ? ' ovp-card-active' : '') + '" data-pack-id="' + safeId + '">' +
        '<div class="ovp-card-top">' +
          '<div class="ovp-card-title-row">' +
            '<strong class="ovp-card-name">' + safeName + '</strong>' +
            '<span class="ovp-ver">v' + safeVer + '</span>' +
            badgeHtml +
            sizeBadge +
          '</div>' +
          '<div class="ovp-card-author">by ' + safeAuthor +
            (safeParent ? ' &middot; remix of <code>' + safeParent + '</code>' : '') +
          '</div>' +
        '</div>' +
        (safeDesc ? '<div class="ovp-card-desc">' + safeDesc + '</div>' : '') +
        '<div class="ovp-swatches">' + swatchesHtml + '</div>' +
        '<div class="ovp-card-stats">' +
          '<span>&#9829; ' + likes + '</span>' +
          '<span>&#8681; ' + downloads + '</span>' +
          '<span>&#8635; ' + remixCount + ' remixes</span>' +
        '</div>' +
        '<div class="ovp-card-actions">' +
          (isSchem
            ? '<button type="button" class="ovp-btn ovp-btn-primary" data-action="load-schematic" data-id="' + safeId + '">Load Blueprint</button>'
            : '<button type="button" class="ovp-btn ovp-btn-primary" data-action="apply-pack" data-id="' + safeId + '">' + (isActive ? 'Re-Apply' : 'Apply Pack') + '</button>'
          ) +
          (!item.builtin
            ? '<button type="button" class="ovp-btn" data-action="like-pack" data-id="' + safeId + '">&#9829; Like</button>'
            : ''
          ) +
          '<button type="button" class="ovp-btn" data-action="remix-pack" data-id="' + safeId + '">Remix</button>' +
          (remixCount > 0 && !item.builtin
            ? '<button type="button" class="ovp-btn" data-action="view-remixes" data-id="' + safeId + '">Remixes (' + remixCount + ')</button>'
            : ''
          ) +
          (canDelete
            ? '<button type="button" class="ovp-btn ovp-btn-danger" data-action="delete-pack" data-id="' + safeId + '">Delete</button>'
            : ''
          ) +
        '</div>' +
      '</div>'
    );
  }

  // ===========================================================================
  // Minecraft-Styled Resource Packs & Schematics Hub Modal + 16x16 Pixel Editor
  // ===========================================================================

  function ensureModalStyles() {
    if (typeof document === 'undefined' || document.getElementById('ov-packs-style')) return;
    var style = document.createElement('style');
    style.id = 'ov-packs-style';
    style.textContent = [
      '#ov-packs-modal { position:fixed; inset:0; z-index:9400; background:rgba(0,0,0,0.72); display:flex; align-items:center; justify-content:center; padding:14px; font-family:var(--mc-font, monospace); }',
      '.ovp-win { width:min(940px, 96vw); max-height:90vh; display:flex; flex-direction:column; background:#c6c6c6; border:3px solid #000; box-shadow:inset 3px 3px 0 #fff, inset -3px -3px 0 #555; color:#2b2b2b; }',
      '.ovp-hdr { display:flex; align-items:center; justify-content:space-between; padding:10px 14px; border-bottom:2px solid #555; background:#b8b8b8; gap:10px; }',
      '.ovp-hdr h2 { margin:0; font-size:16px; color:#222; letter-spacing:0.4px; }',
      '.ovp-tabs { display:flex; gap:6px; padding:8px 14px 0; border-bottom:2px solid #555; background:#b0b0b0; flex-wrap:wrap; }',
      '.ovp-tab { padding:6px 12px; background:#8b8b8b; border:2px solid #000; border-bottom:none; color:#fff; text-shadow:1px 1px 0 #333; cursor:pointer; font-family:inherit; font-size:13px; }',
      '.ovp-tab.active { background:#c6c6c6; color:#222; text-shadow:none; font-weight:bold; }',
      '.ovp-body { padding:12px 14px; overflow-y:auto; flex:1; display:flex; flex-direction:column; gap:10px; }',
      '.ovp-banner { display:flex; align-items:center; justify-content:space-between; gap:10px; padding:8px 10px; background:#8b8b8b; color:#fff; border:2px solid #373737; box-shadow:inset 2px 2px 0 #555; font-size:13px; flex-wrap:wrap; }',
      '.ovp-status { padding:7px 10px; border:2px solid #000; font-size:12px; background:#e7f5e1; color:#1d4d1d; }',
      '.ovp-status.err { background:#fbe2e2; color:#7a1818; }',
      '.ovp-toolbar { display:flex; gap:8px; flex-wrap:wrap; align-items:center; }',
      '.ovp-input, .ovp-select, .ovp-textarea { background:#222; color:#fff; border:2px solid #555; padding:5px 8px; font-family:inherit; font-size:12px; }',
      '.ovp-textarea { width:100%; min-height:56px; resize:vertical; box-sizing:border-box; }',
      '.ovp-grid { display:grid; grid-template-columns:repeat(auto-fill, minmax(268px, 1fr)); gap:10px; }',
      '.ovp-card { background:#d4d4d4; border:2px solid #373737; box-shadow:inset 2px 2px 0 #eee, inset -2px -2px 0 #777; padding:10px; display:flex; flex-direction:column; gap:6px; }',
      '.ovp-card-active { border-color:#1f7a1f; box-shadow:inset 2px 2px 0 #c8f5c8, inset -2px -2px 0 #3f8a3f; }',
      '.ovp-card-title-row { display:flex; align-items:center; gap:5px; flex-wrap:wrap; }',
      '.ovp-card-name { font-size:14px; color:#1e1e1e; }',
      '.ovp-ver { font-size:11px; color:#555; }',
      '.ovp-pill { font-size:10px; padding:1px 5px; background:#6f6f6f; color:#fff; border:1px solid #222; }',
      '.ovp-pill-builtin { background:#3b6ea5; }',
      '.ovp-pill-active { background:#2e8b2e; }',
      '.ovp-pill-remix { background:#7c4dff; }',
      '.ovp-card-author { font-size:11px; color:#4f4f4f; }',
      '.ovp-card-desc { font-size:12px; color:#333; line-height:1.35; }',
      '.ovp-swatches { display:flex; gap:4px; flex-wrap:wrap; min-height:14px; }',
      '.ovp-swatch { width:16px; height:16px; border:1px solid #222; display:inline-block; }',
      '.ovp-card-stats { display:flex; gap:10px; font-size:11px; color:#444; }',
      '.ovp-card-actions { display:flex; gap:6px; flex-wrap:wrap; margin-top:auto; padding-top:4px; }',
      '.ovp-btn { padding:5px 10px; background:#8b8b8b; color:#fff; border:2px solid #000; box-shadow:inset 2px 2px 0 #b8b8b8, inset -2px -2px 0 #555; cursor:pointer; font-family:inherit; font-size:12px; text-shadow:1px 1px 0 #333; }',
      '.ovp-btn:hover { background:#9b9b9b; color:#ffffa0; }',
      '.ovp-btn-primary { background:#3e8e41; box-shadow:inset 2px 2px 0 #66bb6a, inset -2px -2px 0 #235826; }',
      '.ovp-btn-primary:hover { background:#4ca650; }',
      '.ovp-btn-danger { background:#a83232; box-shadow:inset 2px 2px 0 #d9534f, inset -2px -2px 0 #6b1d1d; }',
      '.ovp-editor-layout { display:grid; grid-template-columns:286px 1fr; gap:14px; align-items:start; }',
      '@media (max-width:720px) { .ovp-editor-layout { grid-template-columns:1fr; } }',
      '.ovp-canvas-box { background:#8b8b8b; padding:10px; border:2px solid #000; box-shadow:inset 2px 2px 0 #373737, inset -2px -2px 0 #fff; display:flex; flex-direction:column; align-items:center; gap:8px; }',
      '#ovp-pixel-canvas { width:256px; height:256px; image-rendering:pixelated; border:2px solid #000; cursor:crosshair; background:repeating-conic-gradient(#777 0% 25%, #999 0% 50%) 50% / 16px 16px; }',
      '.ovp-palette { display:grid; grid-template-columns:repeat(8, 24px); gap:4px; }',
      '.ovp-pal-btn { width:24px; height:24px; border:2px solid #222; cursor:pointer; padding:0; }',
      '.ovp-pal-btn.selected { border-color:#ffff55; transform:scale(1.1); }',
      '.ovp-draft-tiles { display:flex; flex-wrap:wrap; gap:6px; margin-top:4px; }',
      '.ovp-draft-chip { display:inline-flex; align-items:center; gap:4px; background:#8b8b8b; color:#fff; border:1px solid #000; padding:2px 6px; font-size:11px; }'
    ].join('\n');
    document.head.appendChild(style);
  }

  function extractAtlasTileHex(tileKey) {
    var tileMap = getTileIndexMap();
    var layer = tileMap[tileKey];
    var atlas = getAtlasPixelBuffer();
    var out = new Array(256);
    if (atlas && layer !== undefined && (layer + 1) * LAYER_BYTES <= atlas.length) {
      var base = layer * LAYER_BYTES;
      for (var i = 0; i < 256; i++) {
        var off = base + i * 4;
        var a = atlas[off + 3];
        out[i] = a < 8 ? null : rgbToHex(atlas[off], atlas[off + 1], atlas[off + 2], a);
      }
      return out;
    }
    for (var j = 0; j < 256; j++) out[j] = '#8b8b8b';
    return out;
  }

  function floodFill16(pixels, startX, startY, nextColor) {
    var idx = startY * 16 + startX;
    var target = pixels[idx];
    if (target === nextColor) return;
    var queue = [[startX, startY]];
    var seen = new Uint8Array(256);
    seen[idx] = 1;
    while (queue.length > 0) {
      var cur = queue.shift();
      var x = cur[0], y = cur[1];
      pixels[y * 16 + x] = nextColor;
      var dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
      for (var d = 0; d < 4; d++) {
        var nx = x + dirs[d][0];
        var ny = y + dirs[d][1];
        if (nx < 0 || nx >= 16 || ny < 0 || ny >= 16) continue;
        var ni = ny * 16 + nx;
        if (!seen[ni] && pixels[ni] === target) {
          seen[ni] = 1;
          queue.push([nx, ny]);
        }
      }
    }
  }

  function closeModal() {
    if (_keyHandler && typeof document !== 'undefined') {
      document.removeEventListener('keydown', _keyHandler, true);
      _keyHandler = null;
    }
    if (_modalEl && _modalEl.parentNode) {
      _modalEl.parentNode.removeChild(_modalEl);
    }
    _modalEl = null;
    _modalGame = null;
  }

  function isModalOpen() {
    return Boolean(_modalEl && _modalEl.parentNode);
  }

  function openModal(game, opts) {
    if (typeof document === 'undefined') return null;
    closeModal();
    ensureModalStyles();

    if (typeof document.exitPointerLock === 'function' && document.pointerLockElement) {
      try { document.exitPointerLock(); } catch (_) {}
    }

    _modalGame = game || null;
    var initialTab = (opts && opts.tab) || 'resource_packs';

    var uiState = {
      tab: initialTab,
      sort: 'popular',
      query: '',
      remixesOf: '',
      statusMsg: '',
      statusErr: false,
      loading: false,
      communityPacks: [],
      communitySchematics: [],
      // 16x16 editor draft state
      editorTile: 'GRASS_TOP',
      editorTool: 'pencil', // pencil | eraser | fill | eyedropper
      editorColor: '#5ea83c',
      editorGrid: true,
      editorPixels: extractAtlasTileHex('GRASS_TOP'),
      editorUndo: [],
      draftTiles: Object.create(null),
      draftName: '',
      draftVersion: '1.0.0',
      draftDesc: '',
      draftParentId: '',
      // Schematic publisher state
      schemOpen: false,
      schemName: '',
      schemVersion: '1.0.0',
      schemDesc: '',
      schemParentId: '',
      schemJson: ''
    };

    var overlay = document.createElement('div');
    overlay.id = 'ov-packs-modal';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'Resource Packs & Schematics Hub');
    _modalEl = overlay;

    function setStatus(msg, isErr) {
      uiState.statusMsg = String(msg || '');
      uiState.statusErr = Boolean(isErr);
    }

    function findPackById(id) {
      for (var i = 0; i < BUILTIN_PACKS.length; i++) {
        if (BUILTIN_PACKS[i].id === id) return BUILTIN_PACKS[i];
      }
      for (var j = 0; j < BUILTIN_SCHEMATICS.length; j++) {
        if (BUILTIN_SCHEMATICS[j].id === id) return BUILTIN_SCHEMATICS[j];
      }
      for (var k = 0; k < uiState.communityPacks.length; k++) {
        if (uiState.communityPacks[k].id === id) return uiState.communityPacks[k];
      }
      for (var m = 0; m < uiState.communitySchematics.length; m++) {
        if (uiState.communitySchematics[m].id === id) return uiState.communitySchematics[m];
      }
      return null;
    }

    function loadCommunityList(kind) {
      uiState.loading = true;
      render();
      return apiFetchPacks({
        kind: kind,
        sort: uiState.sort,
        q: uiState.query,
        remixesOf: uiState.remixesOf
      }).then(function (res) {
        uiState.loading = false;
        if (res && res.ok && Array.isArray(res.items)) {
          if (kind === 'schematic') uiState.communitySchematics = res.items;
          else uiState.communityPacks = res.items;
        }
        render();
      });
    }

    function drawEditorCanvas(canvas) {
      if (!canvas || typeof canvas.getContext !== 'function') return;
      var ctx = canvas.getContext('2d');
      var w = canvas.width;
      var scale = w / 16;
      ctx.clearRect(0, 0, w, w);
      for (var y = 0; y < 16; y++) {
        for (var x = 0; x < 16; x++) {
          var col = uiState.editorPixels[y * 16 + x];
          if (col) {
            ctx.fillStyle = sanitizeHexColor(col, '#8b8b8b');
            ctx.fillRect(x * scale, y * scale, scale, scale);
          }
        }
      }
      if (uiState.editorGrid) {
        ctx.strokeStyle = 'rgba(0,0,0,0.22)';
        ctx.lineWidth = 1;
        for (var g = 1; g < 16; g++) {
          ctx.beginPath();
          ctx.moveTo(g * scale + 0.5, 0);
          ctx.lineTo(g * scale + 0.5, w);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(0, g * scale + 0.5);
          ctx.lineTo(w, g * scale + 0.5);
          ctx.stroke();
        }
      }
    }

    function commitEditorTileToDraft() {
      uiState.draftTiles[uiState.editorTile] = uiState.editorPixels.slice();
    }

    function buildDraftPackObject() {
      commitEditorTileToDraft();
      var tilesObj = {};
      var keys = Object.keys(uiState.draftTiles);
      for (var i = 0; i < keys.length; i++) {
        tilesObj[keys[i]] = uiState.draftTiles[keys[i]].slice();
      }
      var previewColors = [];
      for (var j = 0; j < keys.length && previewColors.length < 6; j++) {
        var arr = tilesObj[keys[j]];
        for (var p = 0; p < arr.length; p++) {
          if (arr[p]) {
            var c = arr[p].slice(0, 7);
            if (previewColors.indexOf(c) === -1) {
              previewColors.push(c);
              break;
            }
          }
        }
      }
      return {
        id: 'draft_preview',
        kind: 'resource_pack',
        name: uiState.draftName.trim() || 'Custom Pack Preview',
        version: uiState.draftVersion.trim() || '1.0.0',
        description: uiState.draftDesc.trim(),
        parentId: uiState.draftParentId,
        previewColors: previewColors.length ? previewColors : ['#5ea83c', '#8b5e3c', '#8e8e8e'],
        payload: { format: 'openvoxel_resource_pack_v1', tileSize: 16, tiles: tilesObj }
      };
    }

    function render() {
      var user = getCurrentUser();
      var userId = user ? user.id : '';
      var activeLabel = _activePackMeta ? (_activePackMeta.name + ' (v' + _activePackMeta.version + ')') : 'Default OpenVoxel Atlas';

      var bodyHtml = '';
      if (uiState.statusMsg) {
        bodyHtml += '<div class="ovp-status' + (uiState.statusErr ? ' err' : '') + '">' + escHtml(uiState.statusMsg) + '</div>';
      }

      if (uiState.tab === 'resource_packs') {
        bodyHtml +=
          '<div class="ovp-banner">' +
            '<span>Active Texture Pack: <strong>' + escHtml(activeLabel) + '</strong></span>' +
            '<button type="button" class="ovp-btn" data-action="reset-pack">Reset to Default</button>' +
          '</div>' +
          '<div class="ovp-toolbar">' +
            '<input type="text" class="ovp-input" id="ovp-search" placeholder="Search packs..." value="' + escHtml(uiState.query) + '" />' +
            '<select class="ovp-select" id="ovp-sort">' +
              '<option value="popular"' + (uiState.sort === 'popular' ? ' selected' : '') + '>Sort: Popular</option>' +
              '<option value="newest"' + (uiState.sort === 'newest' ? ' selected' : '') + '>Sort: Newest</option>' +
              '<option value="downloads"' + (uiState.sort === 'downloads' ? ' selected' : '') + '>Sort: Most Downloaded</option>' +
            '</select>' +
            '<button type="button" class="ovp-btn" data-action="refresh-list">Refresh</button>' +
            (uiState.remixesOf
              ? '<span class="ovp-pill ovp-pill-remix">Remixes of ' + escHtml(uiState.remixesOf) + '</span>' +
                '<button type="button" class="ovp-btn" data-action="clear-remix-filter">Show All</button>'
              : ''
            ) +
          '</div>';

        if (!uiState.remixesOf) {
          bodyHtml += '<div style="font-size:12px;font-weight:bold;">Built-in Starter Packs (Instant Hot-Swap)</div><div class="ovp-grid">';
          for (var b = 0; b < BUILTIN_PACKS.length; b++) {
            var bp = BUILTIN_PACKS[b];
            if (uiState.query && (bp.name + ' ' + bp.description).toLowerCase().indexOf(uiState.query.toLowerCase()) === -1) continue;
            bodyHtml += renderPackCardHtml(bp, { isActive: _activePackId === bp.id, canDelete: false });
          }
          bodyHtml += '</div>';
        }

        bodyHtml += '<div style="font-size:12px;font-weight:bold;">Community Resource Packs' + (uiState.loading ? ' (Loading...)' : '') + '</div>';
        if (uiState.communityPacks.length === 0) {
          bodyHtml += '<div class="ovp-card"><em>No community resource packs matched yet. Craft one in the Create / Remix tab!</em></div>';
        } else {
          bodyHtml += '<div class="ovp-grid">';
          for (var cp = 0; cp < uiState.communityPacks.length; cp++) {
            var item = uiState.communityPacks[cp];
            bodyHtml += renderPackCardHtml(item, {
              isActive: _activePackId === item.id,
              canDelete: Boolean(userId && item.authorId === userId)
            });
          }
          bodyHtml += '</div>';
        }
      } else if (uiState.tab === 'schematics') {
        bodyHtml +=
          '<div class="ovp-toolbar">' +
            '<input type="text" class="ovp-input" id="ovp-search" placeholder="Search schematics..." value="' + escHtml(uiState.query) + '" />' +
            '<select class="ovp-select" id="ovp-sort">' +
              '<option value="popular"' + (uiState.sort === 'popular' ? ' selected' : '') + '>Sort: Popular</option>' +
              '<option value="newest"' + (uiState.sort === 'newest' ? ' selected' : '') + '>Sort: Newest</option>' +
              '<option value="downloads"' + (uiState.sort === 'downloads' ? ' selected' : '') + '>Sort: Most Downloaded</option>' +
            '</select>' +
            '<button type="button" class="ovp-btn" data-action="refresh-list">Refresh</button>' +
            '<button type="button" class="ovp-btn ovp-btn-primary" data-action="toggle-schem-pub">' + (uiState.schemOpen ? 'Hide Publisher' : '+ Publish Schematic') + '</button>' +
            (uiState.remixesOf
              ? '<span class="ovp-pill ovp-pill-remix">Remixes of ' + escHtml(uiState.remixesOf) + '</span>' +
                '<button type="button" class="ovp-btn" data-action="clear-remix-filter">Show All</button>'
              : ''
            ) +
          '</div>';

        if (uiState.schemOpen) {
          bodyHtml +=
            '<div class="ovp-card">' +
              '<strong>' + (uiState.schemParentId ? ('Remix Schematic (' + escHtml(uiState.schemParentId) + ')') : 'Publish Schematic') + '</strong>' +
              '<div class="ovp-toolbar">' +
                '<input type="text" class="ovp-input" id="ovp-schem-name" placeholder="Schematic name" value="' + escHtml(uiState.schemName) + '" />' +
                '<input type="text" class="ovp-input" id="ovp-schem-ver" style="width:90px" placeholder="1.0.0" value="' + escHtml(uiState.schemVersion) + '" />' +
                '<button type="button" class="ovp-btn" data-action="import-active-bp">Use Active Blueprint</button>' +
              '</div>' +
              '<input type="text" class="ovp-input" id="ovp-schem-desc" placeholder="Short description" value="' + escHtml(uiState.schemDesc) + '" />' +
              '<textarea class="ovp-textarea" id="ovp-schem-json" placeholder=\'{"size":[3,3,3],"palette":["STONE_BRICKS"],"voxels":[[0,0,0,0]]}\'>' + escHtml(uiState.schemJson) + '</textarea>' +
              '<div class="ovp-toolbar">' +
                '<button type="button" class="ovp-btn ovp-btn-primary" data-action="publish-schematic">Publish Schematic</button>' +
                (uiState.schemParentId ? '<button type="button" class="ovp-btn" data-action="clear-schem-parent">Clear Remix Parent</button>' : '') +
              '</div>' +
            '</div>';
        }

        if (!uiState.remixesOf) {
          bodyHtml += '<div style="font-size:12px;font-weight:bold;">Starter Schematics</div><div class="ovp-grid">';
          for (var bs = 0; bs < BUILTIN_SCHEMATICS.length; bs++) {
            var sc = BUILTIN_SCHEMATICS[bs];
            if (uiState.query && (sc.name + ' ' + sc.description).toLowerCase().indexOf(uiState.query.toLowerCase()) === -1) continue;
            bodyHtml += renderPackCardHtml(sc, { isActive: false, canDelete: false });
          }
          bodyHtml += '</div>';
        }

        bodyHtml += '<div style="font-size:12px;font-weight:bold;">Community Schematics' + (uiState.loading ? ' (Loading...)' : '') + '</div>';
        if (uiState.communitySchematics.length === 0) {
          bodyHtml += '<div class="ovp-card"><em>No community schematics found yet. Publish your build above!</em></div>';
        } else {
          bodyHtml += '<div class="ovp-grid">';
          for (var cs = 0; cs < uiState.communitySchematics.length; cs++) {
            var sItem = uiState.communitySchematics[cs];
            bodyHtml += renderPackCardHtml(sItem, {
              isActive: false,
              canDelete: Boolean(userId && sItem.authorId === userId)
            });
          }
          bodyHtml += '</div>';
        }
      } else {
        // Tab: Create / Remix Pack (16x16 Block Texture Editor)
        var allTiles = getAllTileKeys();
        var orderedTiles = FEATURED_EDITOR_TILES.slice();
        for (var ti = 0; ti < allTiles.length; ti++) {
          if (orderedTiles.indexOf(allTiles[ti]) === -1) orderedTiles.push(allTiles[ti]);
        }
        var tileOptions = '';
        for (var oi = 0; oi < orderedTiles.length; oi++) {
          var tk = orderedTiles[oi];
          tileOptions += '<option value="' + escHtml(tk) + '"' + (uiState.editorTile === tk ? ' selected' : '') + '>' +
            escHtml(tk) + (uiState.draftTiles[tk] ? ' *' : '') + '</option>';
        }
        var palHtml = '';
        for (var pi = 0; pi < EDITOR_PALETTE.length; pi++) {
          var sw = sanitizeHexColor(EDITOR_PALETTE[pi], '#8b8b8b');
          palHtml += '<button type="button" class="ovp-pal-btn' + (uiState.editorColor.toLowerCase() === sw ? ' selected' : '') +
            '" data-action="pick-swatch" data-color="' + sw + '" style="background:' + sw + ';" title="' + sw + '"></button>';
        }
        var draftKeys = Object.keys(uiState.draftTiles);
        var chipsHtml = '';
        for (var dk = 0; dk < draftKeys.length; dk++) {
          var dKey = escHtml(draftKeys[dk]);
          chipsHtml += '<span class="ovp-draft-chip">' + dKey +
            ' <button type="button" class="ovp-btn" style="padding:0 4px;font-size:10px;" data-action="edit-draft-tile" data-tile="' + dKey + '">Edit</button>' +
            ' <button type="button" class="ovp-btn ovp-btn-danger" style="padding:0 4px;font-size:10px;" data-action="remove-draft-tile" data-tile="' + dKey + '">x</button>' +
            '</span>';
        }

        bodyHtml +=
          '<div class="ovp-editor-layout">' +
            '<div class="ovp-canvas-box">' +
              '<canvas id="ovp-pixel-canvas" width="256" height="256"></canvas>' +
              '<div class="ovp-toolbar">' +
                '<button type="button" class="ovp-btn' + (uiState.editorTool === 'pencil' ? ' ovp-btn-primary' : '') + '" data-action="tool" data-tool="pencil">Pencil</button>' +
                '<button type="button" class="ovp-btn' + (uiState.editorTool === 'fill' ? ' ovp-btn-primary' : '') + '" data-action="tool" data-tool="fill">Bucket</button>' +
                '<button type="button" class="ovp-btn' + (uiState.editorTool === 'eyedropper' ? ' ovp-btn-primary' : '') + '" data-action="tool" data-tool="eyedropper">Pick</button>' +
                '<button type="button" class="ovp-btn' + (uiState.editorTool === 'eraser' ? ' ovp-btn-primary' : '') + '" data-action="tool" data-tool="eraser">Erase</button>' +
              '</div>' +
              '<div class="ovp-toolbar">' +
                '<input type="color" id="ovp-color-picker" value="' + sanitizeHexColor(uiState.editorColor, '#5ea83c') + '" />' +
                '<button type="button" class="ovp-btn" data-action="editor-undo">Undo</button>' +
                '<button type="button" class="ovp-btn" data-action="toggle-grid">' + (uiState.editorGrid ? 'Grid: ON' : 'Grid: OFF') + '</button>' +
              '</div>' +
              '<div class="ovp-palette">' + palHtml + '</div>' +
            '</div>' +
            '<div class="ovp-card">' +
              '<div style="font-weight:bold;font-size:13px;">16x16 Block Face Editor &amp; Publisher</div>' +
              (uiState.draftParentId
                ? '<div class="ovp-banner"><span>Remixing Pack: <code>' + escHtml(uiState.draftParentId) + '</code></span>' +
                  '<button type="button" class="ovp-btn" data-action="clear-draft-parent">Clear Parent</button></div>'
                : ''
              ) +
              '<label style="font-size:12px;">Target Block Tile:</label>' +
              '<div class="ovp-toolbar">' +
                '<select class="ovp-select" id="ovp-tile-select" style="flex:1;">' + tileOptions + '</select>' +
                '<button type="button" class="ovp-btn" data-action="load-atlas-tile">Load Live Tile</button>' +
                '<button type="button" class="ovp-btn" data-action="save-tile-draft">Save Tile</button>' +
              '</div>' +
              '<label style="font-size:12px;">Pack Name &amp; Version:</label>' +
              '<div class="ovp-toolbar">' +
                '<input type="text" class="ovp-input" id="ovp-draft-name" style="flex:1;" placeholder="My Crisp Pack" value="' + escHtml(uiState.draftName) + '" />' +
                '<input type="text" class="ovp-input" id="ovp-draft-ver" style="width:90px;" placeholder="1.0.0" value="' + escHtml(uiState.draftVersion) + '" />' +
              '</div>' +
              '<label style="font-size:12px;">Description:</label>' +
              '<textarea class="ovp-textarea" id="ovp-draft-desc" placeholder="Describe your custom 16x16 textures...">' + escHtml(uiState.draftDesc) + '</textarea>' +
              '<div style="font-size:11px;">Modified Tiles (' + draftKeys.length + ' / ' + MAX_TILES_PER_PACK + '):</div>' +
              '<div class="ovp-draft-tiles">' + (chipsHtml || '<em>Paint pixels above to add tiles</em>') + '</div>' +
              '<div class="ovp-toolbar" style="margin-top:8px;">' +
                '<button type="button" class="ovp-btn ovp-btn-primary" data-action="preview-draft">Apply Live Preview</button>' +
                '<button type="button" class="ovp-btn" data-action="reset-pack">Reset Default</button>' +
                '<button type="button" class="ovp-btn ovp-btn-primary" data-action="publish-draft">' + (uiState.draftParentId ? 'Publish Remix' : 'Publish Pack') + '</button>' +
              '</div>' +
            '</div>' +
          '</div>';
      }

      overlay.innerHTML =
        '<div class="ovp-win">' +
          '<div class="ovp-hdr">' +
            '<h2>Resource Packs &amp; Schematics</h2>' +
            '<button type="button" class="ovp-btn" data-action="close-modal">X</button>' +
          '</div>' +
          '<div class="ovp-tabs">' +
            '<button type="button" class="ovp-tab' + (uiState.tab === 'resource_packs' ? ' active' : '') + '" data-action="tab" data-tab="resource_packs">Resource Packs</button>' +
            '<button type="button" class="ovp-tab' + (uiState.tab === 'schematics' ? ' active' : '') + '" data-action="tab" data-tab="schematics">Schematics</button>' +
            '<button type="button" class="ovp-tab' + (uiState.tab === 'editor' ? ' active' : '') + '" data-action="tab" data-tab="editor">Create / Remix Pack</button>' +
          '</div>' +
          '<div class="ovp-body">' + bodyHtml + '</div>' +
        '</div>';

      bindModalControls();
    }

    function bindModalControls() {
      var searchInput = overlay.querySelector('#ovp-search');
      if (searchInput) {
        searchInput.addEventListener('input', function () {
          uiState.query = searchInput.value;
        });
        searchInput.addEventListener('keydown', function (e) {
          if (e.key === 'Enter') {
            loadCommunityList(uiState.tab === 'schematics' ? 'schematic' : 'resource_pack');
          }
        });
      }
      var sortSel = overlay.querySelector('#ovp-sort');
      if (sortSel) {
        sortSel.addEventListener('change', function () {
          uiState.sort = sortSel.value;
          loadCommunityList(uiState.tab === 'schematics' ? 'schematic' : 'resource_pack');
        });
      }

      var tileSel = overlay.querySelector('#ovp-tile-select');
      if (tileSel) {
        tileSel.addEventListener('change', function () {
          commitEditorTileToDraft();
          uiState.editorTile = tileSel.value;
          uiState.editorUndo = [];
          uiState.editorPixels = uiState.draftTiles[uiState.editorTile]
            ? uiState.draftTiles[uiState.editorTile].slice()
            : extractAtlasTileHex(uiState.editorTile);
          render();
        });
      }

      var colorPicker = overlay.querySelector('#ovp-color-picker');
      if (colorPicker) {
        colorPicker.addEventListener('input', function () {
          uiState.editorColor = sanitizeHexColor(colorPicker.value, '#5ea83c');
        });
      }

      var draftName = overlay.querySelector('#ovp-draft-name');
      if (draftName) draftName.addEventListener('input', function () { uiState.draftName = draftName.value; });
      var draftVer = overlay.querySelector('#ovp-draft-ver');
      if (draftVer) draftVer.addEventListener('input', function () { uiState.draftVersion = draftVer.value; });
      var draftDesc = overlay.querySelector('#ovp-draft-desc');
      if (draftDesc) draftDesc.addEventListener('input', function () { uiState.draftDesc = draftDesc.value; });

      var sName = overlay.querySelector('#ovp-schem-name');
      if (sName) sName.addEventListener('input', function () { uiState.schemName = sName.value; });
      var sVer = overlay.querySelector('#ovp-schem-ver');
      if (sVer) sVer.addEventListener('input', function () { uiState.schemVersion = sVer.value; });
      var sDesc = overlay.querySelector('#ovp-schem-desc');
      if (sDesc) sDesc.addEventListener('input', function () { uiState.schemDesc = sDesc.value; });
      var sJson = overlay.querySelector('#ovp-schem-json');
      if (sJson) sJson.addEventListener('input', function () { uiState.schemJson = sJson.value; });

      var canvas = overlay.querySelector('#ovp-pixel-canvas');
      if (canvas) {
        drawEditorCanvas(canvas);
        var painting = false;
        var paintAt = function (ev, pushUndo) {
          var rect = canvas.getBoundingClientRect();
          var x = Math.floor(((ev.clientX - rect.left) / rect.width) * 16);
          var y = Math.floor(((ev.clientY - rect.top) / rect.height) * 16);
          if (x < 0 || x >= 16 || y < 0 || y >= 16) return;
          var idx = y * 16 + x;
          if (uiState.editorTool === 'eyedropper') {
            var picked = uiState.editorPixels[idx];
            if (picked) {
              uiState.editorColor = sanitizeHexColor(picked.slice(0, 7), uiState.editorColor);
              uiState.editorTool = 'pencil';
              render();
            }
            return;
          }
          if (pushUndo) {
            uiState.editorUndo.push(uiState.editorPixels.slice());
            if (uiState.editorUndo.length > 30) uiState.editorUndo.shift();
          }
          if (uiState.editorTool === 'fill') {
            floodFill16(uiState.editorPixels, x, y, sanitizeHexColor(uiState.editorColor, '#5ea83c'));
          } else if (uiState.editorTool === 'eraser') {
            uiState.editorPixels[idx] = null;
          } else {
            uiState.editorPixels[idx] = sanitizeHexColor(uiState.editorColor, '#5ea83c');
          }
          commitEditorTileToDraft();
          drawEditorCanvas(canvas);
        };
        canvas.addEventListener('pointerdown', function (ev) {
          painting = true;
          paintAt(ev, true);
        });
        canvas.addEventListener('pointermove', function (ev) {
          if (painting && (uiState.editorTool === 'pencil' || uiState.editorTool === 'eraser')) {
            paintAt(ev, false);
          }
        });
        canvas.addEventListener('pointerup', function () { painting = false; });
        canvas.addEventListener('pointerleave', function () { painting = false; });
      }
    }

    overlay.addEventListener('click', function (ev) {
      if (ev.target === overlay) {
        closeModal();
        return;
      }
      var btn = ev.target && ev.target.closest ? ev.target.closest('[data-action]') : null;
      if (!btn) return;
      var action = btn.getAttribute('data-action');
      var id = btn.getAttribute('data-id') || '';

      if (action === 'close-modal') {
        closeModal();
      } else if (action === 'tab') {
        uiState.tab = btn.getAttribute('data-tab') || 'resource_packs';
        uiState.remixesOf = '';
        setStatus('', false);
        render();
        if (uiState.tab === 'resource_packs') loadCommunityList('resource_pack');
        else if (uiState.tab === 'schematics') loadCommunityList('schematic');
      } else if (action === 'refresh-list') {
        loadCommunityList(uiState.tab === 'schematics' ? 'schematic' : 'resource_pack');
      } else if (action === 'clear-remix-filter') {
        uiState.remixesOf = '';
        loadCommunityList(uiState.tab === 'schematics' ? 'schematic' : 'resource_pack');
      } else if (action === 'reset-pack') {
        resetResourcePack(_modalGame);
        setStatus('Restored default OpenVoxel textures.', false);
        render();
      } else if (action === 'apply-pack') {
        var found = findPackById(id);
        if (found && found.payload) {
          try {
            applyResourcePack(found, _modalGame);
            setStatus('Applied "' + found.name + '"!', false);
          } catch (e) {
            setStatus(e.message || 'Failed to apply pack', true);
          }
          render();
        } else {
          setStatus('Downloading pack...', false);
          render();
          apiGetPack(id).then(function (res) {
            if (!res || !res.ok || !res.pack) {
              setStatus((res && res.error) || 'Could not load pack', true);
            } else {
              try {
                applyResourcePack(res.pack, _modalGame);
                setStatus('Applied "' + res.pack.name + '"!', false);
              } catch (e2) {
                setStatus(e2.message || 'Failed to apply pack', true);
              }
            }
            render();
          });
        }
      } else if (action === 'load-schematic') {
        var applySchem = function (packObj) {
          try {
            var bp = schematicToBlueprint(packObj);
            if (_modalGame) _modalGame._activeBlueprint = bp;
            if (MC.Blueprints && typeof MC.Blueprints.saveBlueprint === 'function') {
              try { MC.Blueprints.saveBlueprint(bp); } catch (_) {}
            }
            setStatus('Loaded schematic "' + bp.name + '" (' + bp.size.join('x') + ') into active blueprint!', false);
          } catch (e) {
            setStatus(e.message || 'Failed to load schematic', true);
          }
          render();
        };
        var localSchem = findPackById(id);
        if (localSchem && localSchem.payload) {
          applySchem(localSchem);
        } else {
          setStatus('Downloading schematic...', false);
          render();
          apiGetPack(id).then(function (res) {
            if (!res || !res.ok || !res.pack) {
              setStatus((res && res.error) || 'Could not load schematic', true);
              render();
            } else {
              applySchem(res.pack);
            }
          });
        }
      } else if (action === 'like-pack') {
        apiToggleLike(id).then(function (res) {
          if (!res || !res.ok) {
            setStatus((res && res.error) || 'Sign in to like packs', true);
          } else {
            var target = findPackById(id);
            if (target) target.likes = res.likes;
            setStatus(res.liked ? 'Liked!' : 'Like removed.', false);
          }
          render();
        });
      } else if (action === 'view-remixes') {
        uiState.remixesOf = id;
        loadCommunityList(uiState.tab === 'schematics' ? 'schematic' : 'resource_pack');
      } else if (action === 'remix-pack') {
        var startRemix = function (packObj) {
          if (packObj.kind === 'schematic') {
            uiState.tab = 'schematics';
            uiState.schemOpen = true;
            uiState.schemParentId = packObj.builtin ? '' : packObj.id;
            uiState.schemName = packObj.name + ' Remix';
            uiState.schemVersion = '1.0.1';
            uiState.schemDesc = packObj.description || '';
            uiState.schemJson = JSON.stringify(packObj.payload || {});
            setStatus('Loaded schematic into Remix publisher.', false);
            render();
            return;
          }
          uiState.tab = 'editor';
          uiState.draftParentId = packObj.builtin ? '' : packObj.id;
          uiState.draftName = packObj.name + ' Remix';
          uiState.draftVersion = '1.0.1';
          uiState.draftDesc = packObj.description || '';
          uiState.draftTiles = Object.create(null);
          var srcTiles = (packObj.payload && packObj.payload.tiles) || {};
          var sk = Object.keys(srcTiles);
          for (var i = 0; i < sk.length; i++) {
            if (Array.isArray(srcTiles[sk[i]]) && srcTiles[sk[i]].length === 256) {
              uiState.draftTiles[sk[i]] = srcTiles[sk[i]].slice();
            }
          }
          if (sk.length > 0 && uiState.draftTiles[sk[0]]) {
            uiState.editorTile = sk[0];
            uiState.editorPixels = uiState.draftTiles[sk[0]].slice();
          }
          setStatus('Loaded "' + packObj.name + '" into 16x16 editor for remixing!', false);
          render();
        };
        var itemToRemix = findPackById(id);
        if (itemToRemix && itemToRemix.payload) {
          startRemix(itemToRemix);
        } else {
          apiGetPack(id).then(function (res) {
            if (res && res.ok && res.pack) startRemix(res.pack);
            else { setStatus((res && res.error) || 'Failed to load item for remix', true); render(); }
          });
        }
      } else if (action === 'delete-pack') {
        apiDeletePack(id).then(function (res) {
          if (!res || !res.ok) {
            setStatus((res && res.error) || 'Delete failed', true);
            render();
          } else {
            setStatus('Deleted item.', false);
            loadCommunityList(uiState.tab === 'schematics' ? 'schematic' : 'resource_pack');
          }
        });
      } else if (action === 'tool') {
        uiState.editorTool = btn.getAttribute('data-tool') || 'pencil';
        render();
      } else if (action === 'pick-swatch') {
        uiState.editorColor = sanitizeHexColor(btn.getAttribute('data-color'), '#5ea83c');
        if (uiState.editorTool === 'eraser') uiState.editorTool = 'pencil';
        render();
      } else if (action === 'toggle-grid') {
        uiState.editorGrid = !uiState.editorGrid;
        render();
      } else if (action === 'editor-undo') {
        if (uiState.editorUndo.length > 0) {
          uiState.editorPixels = uiState.editorUndo.pop();
          commitEditorTileToDraft();
          render();
        }
      } else if (action === 'load-atlas-tile') {
        uiState.editorUndo.push(uiState.editorPixels.slice());
        uiState.editorPixels = extractAtlasTileHex(uiState.editorTile);
        render();
      } else if (action === 'save-tile-draft') {
        commitEditorTileToDraft();
        setStatus('Saved ' + uiState.editorTile + ' to draft pack.', false);
        render();
      } else if (action === 'edit-draft-tile') {
        var targetTile = btn.getAttribute('data-tile');
        if (targetTile && uiState.draftTiles[targetTile]) {
          commitEditorTileToDraft();
          uiState.editorTile = targetTile;
          uiState.editorPixels = uiState.draftTiles[targetTile].slice();
          render();
        }
      } else if (action === 'remove-draft-tile') {
        var remTile = btn.getAttribute('data-tile');
        if (remTile) delete uiState.draftTiles[remTile];
        render();
      } else if (action === 'clear-draft-parent') {
        uiState.draftParentId = '';
        render();
      } else if (action === 'preview-draft') {
        try {
          var draft = buildDraftPackObject();
          applyResourcePack(draft, _modalGame);
          setStatus('Applied live preview to world!', false);
        } catch (e) {
          setStatus(e.message || 'Preview failed', true);
        }
        render();
      } else if (action === 'publish-draft') {
        var packDraft = buildDraftPackObject();
        if (!uiState.draftName.trim() || uiState.draftName.trim().length < 2) {
          setStatus('Enter a pack name (at least 2 characters) before publishing.', true);
          render();
          return;
        }
        setStatus('Publishing resource pack...', false);
        render();
        apiPublishPack({
          kind: 'resource_pack',
          name: packDraft.name,
          version: packDraft.version,
          description: packDraft.description,
          parentId: uiState.draftParentId || undefined,
          previewColors: packDraft.previewColors,
          payload: packDraft.payload
        }).then(function (res) {
          if (!res || !res.ok) {
            setStatus((res && res.error) || 'Publish failed (sign in required)', true);
            render();
          } else {
            setStatus('Published "' + res.pack.name + '"!', false);
            uiState.tab = 'resource_packs';
            loadCommunityList('resource_pack');
          }
        });
      } else if (action === 'toggle-schem-pub') {
        uiState.schemOpen = !uiState.schemOpen;
        render();
      } else if (action === 'clear-schem-parent') {
        uiState.schemParentId = '';
        render();
      } else if (action === 'import-active-bp') {
        var bpSrc = (_modalGame && _modalGame._activeBlueprint) || null;
        if (!bpSrc && MC.Blueprints && typeof MC.Blueprints.listBlueprints === 'function') {
          var savedBps = MC.Blueprints.listBlueprints();
          if (savedBps && savedBps.length) bpSrc = savedBps[0];
        }
        if (!bpSrc) {
          setStatus('No active blueprint found. Capture a structure first or paste JSON below.', true);
        } else {
          var sch = blueprintToSchematic(bpSrc);
          uiState.schemName = uiState.schemName || bpSrc.name || 'My Schematic';
          uiState.schemJson = JSON.stringify(sch);
          setStatus('Imported blueprint "' + (bpSrc.name || 'Structure') + '"!', false);
        }
        render();
      } else if (action === 'publish-schematic') {
        var parsedSchem = safeJsonParse(uiState.schemJson, null);
        if (!parsedSchem) {
          setStatus('Invalid schematic JSON.', true);
          render();
          return;
        }
        if (!uiState.schemName.trim() || uiState.schemName.trim().length < 2) {
          setStatus('Enter a schematic name (at least 2 characters).', true);
          render();
          return;
        }
        setStatus('Publishing schematic...', false);
        render();
        apiPublishPack({
          kind: 'schematic',
          name: uiState.schemName.trim(),
          version: uiState.schemVersion.trim() || '1.0.0',
          description: uiState.schemDesc.trim(),
          parentId: uiState.schemParentId || undefined,
          payload: parsedSchem
        }).then(function (res) {
          if (!res || !res.ok) {
            setStatus((res && res.error) || 'Schematic publish failed (sign in required)', true);
            render();
          } else {
            uiState.schemOpen = false;
            uiState.schemParentId = '';
            setStatus('Published schematic "' + res.pack.name + '"!', false);
            loadCommunityList('schematic');
          }
        });
      }
    });

    _keyHandler = function (ev) {
      if (ev.key === 'Escape') {
        if (typeof ev.preventDefault === 'function') ev.preventDefault();
        if (typeof ev.stopPropagation === 'function') ev.stopPropagation();
        closeModal();
      }
    };
    document.addEventListener('keydown', _keyHandler, true);
    document.body.appendChild(overlay);

    render();
    if (uiState.tab === 'resource_packs') loadCommunityList('resource_pack');
    else if (uiState.tab === 'schematics') loadCommunityList('schematic');

    return overlay;
  }

  // ===========================================================================
  // Public API Export: window.MC.Packs
  // ===========================================================================

  MC.Packs = {
    TILE_SIZE: TILE_SIZE,
    MAX_TILES_PER_PACK: MAX_TILES_PER_PACK,
    MAX_SCHEMATIC_AXIS: MAX_SCHEMATIC_AXIS,
    MAX_SCHEMATIC_VOXELS: MAX_SCHEMATIC_VOXELS,
    TILE_INDEX_MAP: getTileIndexMap(),
    TILE_KEYS: getAllTileKeys(),

    escHtml: escHtml,
    sanitizeHexColor: sanitizeHexColor,
    safeJsonParse: safeJsonParse,
    validateResourcePack: validateResourcePack,
    renderPackCardHtml: renderPackCardHtml,

    getBuiltinPacks: function () { return BUILTIN_PACKS.slice(); },
    getBuiltinSchematics: function () { return BUILTIN_SCHEMATICS.slice(); },
    getActivePackId: function () { return _activePackId; },
    getActivePackMeta: function () { return _activePackMeta ? Object.assign({}, _activePackMeta) : null; },

    applyResourcePack: applyResourcePack,
    resetResourcePack: resetResourcePack,
    restoreSavedPack: restoreSavedPack,

    schematicToBlueprint: schematicToBlueprint,
    blueprintToSchematic: blueprintToSchematic,

    apiFetchPacks: apiFetchPacks,
    apiGetPack: apiGetPack,
    apiPublishPack: apiPublishPack,
    apiToggleLike: apiToggleLike,
    apiDeletePack: apiDeletePack,

    onPackChange: function (fn) {
      if (typeof fn !== 'function') return function () {};
      _changeListeners.push(fn);
      return function () {
        var idx = _changeListeners.indexOf(fn);
        if (idx !== -1) _changeListeners.splice(idx, 1);
      };
    },

    openModal: openModal,
    closeModal: closeModal,
    isModalOpen: isModalOpen
  };
})(typeof window !== 'undefined' ? (window.MC = window.MC || {}) : (globalThis.MC = globalThis.MC || {}));
