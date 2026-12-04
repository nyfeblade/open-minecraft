(function (MC) {
  'use strict';

  var CHUNK_X = (MC.CONST && MC.CONST.CHUNK_X) || 16;
  var CHUNK_Y = (MC.CONST && MC.CONST.CHUNK_Y) || 128;
  var CHUNK_Z = (MC.CONST && MC.CONST.CHUNK_Z) || 16;
  var SEA_LEVEL = (MC.CONST && MC.CONST.SEA_LEVEL) || 44;

  var MAX_UPLOAD_BATCH = 32;
  var PIN_HEARTBEAT_INTERVAL_MS = 9000;
  var AUTO_SYNC_INTERVAL_MS = 12000;
  var VALID_ICONS = ['home', 'village', 'portal', 'castle', 'mine', 'pin'];
  var HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

  // Badlands terracotta strata palette (matching src/worldgen.js BADLANDS_STRATA)
  var BADLANDS_STRATA = [1, 1, 0, 2, 0, 3, 1, 5, 6, 4, 0, 7, 2, 1, 0, 4];
  var TERRACOTTA_PALETTE = [
    [152, 94, 67],   // 0: plain terracotta
    [161, 83, 37],   // 1: orange terracotta
    [186, 133, 36],  // 2: yellow terracotta
    [143, 61, 46],   // 3: red terracotta
    [209, 178, 161], // 4: white/cream terracotta
    [135, 106, 97],  // 5: light gray terracotta
    [77, 51, 35],    // 6: brown terracotta
    [149, 88, 108]   // 7: magenta/rose terracotta
  ];

  // Fallback biome table matching src/registry.js MC.BIOME_DATA exactly
  var FALLBACK_BIOME_DATA = [
    { id: 0,  name: 'Ocean',            grassTint: [0.56, 0.76, 0.40], foliageTint: [0.45, 0.69, 0.30] },
    { id: 1,  name: 'Beach',            grassTint: [0.56, 0.76, 0.40], foliageTint: [0.45, 0.69, 0.30] },
    { id: 2,  name: 'Plains',           grassTint: [0.57, 0.78, 0.35], foliageTint: [0.47, 0.72, 0.25] },
    { id: 3,  name: 'Forest',           grassTint: [0.47, 0.75, 0.35], foliageTint: [0.35, 0.68, 0.24] },
    { id: 4,  name: 'Birch Forest',     grassTint: [0.53, 0.76, 0.40], foliageTint: [0.50, 0.72, 0.34] },
    { id: 5,  name: 'Taiga',            grassTint: [0.52, 0.69, 0.52], foliageTint: [0.38, 0.56, 0.42] },
    { id: 6,  name: 'Desert',           grassTint: [0.75, 0.72, 0.42], foliageTint: [0.68, 0.65, 0.34] },
    { id: 7,  name: 'Mountains',        grassTint: [0.54, 0.71, 0.48], foliageTint: [0.43, 0.64, 0.36] },
    { id: 8,  name: 'River',            grassTint: [0.56, 0.76, 0.40], foliageTint: [0.45, 0.69, 0.30] },
    { id: 9,  name: 'The Nether',       grassTint: [0.58, 0.68, 0.45], foliageTint: [0.48, 0.60, 0.38] },
    { id: 10, name: 'The End',          grassTint: [0.58, 0.68, 0.45], foliageTint: [0.48, 0.60, 0.38] },
    { id: 11, name: 'Jungle',           grassTint: [0.35, 0.80, 0.24], foliageTint: [0.19, 0.73, 0.09] },
    { id: 12, name: 'Swamp',            grassTint: [0.42, 0.44, 0.22], foliageTint: [0.42, 0.44, 0.22], waterTint: [0.38, 0.48, 0.34] },
    { id: 13, name: 'Savanna',          grassTint: [0.75, 0.70, 0.33], foliageTint: [0.68, 0.62, 0.24] },
    { id: 14, name: 'Badlands',         grassTint: [0.56, 0.51, 0.30], foliageTint: [0.62, 0.51, 0.28] },
    { id: 15, name: 'Cherry Grove',     grassTint: [0.71, 0.86, 0.42], foliageTint: [0.97, 0.72, 0.82] },
    { id: 16, name: 'Crimson Forest',   grassTint: [0.58, 0.20, 0.22], foliageTint: [0.64, 0.16, 0.18] },
    { id: 17, name: 'Warped Forest',    grassTint: [0.16, 0.56, 0.52], foliageTint: [0.12, 0.62, 0.56] },
    { id: 18, name: 'Soul Sand Valley', grassTint: [0.38, 0.34, 0.32], foliageTint: [0.38, 0.34, 0.32] }
  ];

  // Blocks skipped when scanning top-down for surface elevation
  var NON_SURFACE_BLOCKS = {
    0: 1,   // AIR
    32: 1,  // TORCH
    37: 1,  // TALL_GRASS
    38: 1,  // POPPY
    39: 1,  // DANDELION
    41: 1,  // LADDER
    54: 1,  // FIRE
    66: 1,  // REDSTONE_WIRE
    67: 1,  // REDSTONE_TORCH
    68: 1,  // LEVER
    69: 1,  // STONE_BUTTON
    70: 1,  // PRESSURE_PLATE
    82: 1,  // RAIL
    83: 1,  // POWERED_RAIL
    94: 1,  // OAK_SIGN
    95: 1,  // GLASS_PANE
    99: 1,  // SOUL_FIRE
    246: 1, // GLOW_BERRIES_VINE
    248: 1, // SPORE_BLOSSOM
    254: 1  // SCULK_VEIN
  };

  // Comprehensive OpenVoxel block RGB color table matching MC.BLOCKS IDs
  var BLOCK_COLORS = {
    1: [122, 178, 78],    // GRASS (biome tinted)
    2: [134, 96, 67],     // DIRT
    3: [125, 125, 125],   // STONE
    4: [110, 110, 110],   // COBBLESTONE
    5: [224, 211, 160],   // SAND
    6: [215, 200, 146],   // SANDSTONE
    7: [136, 132, 130],   // GRAVEL
    8: [158, 164, 176],   // CLAY
    9: [242, 248, 252],   // SNOW
    10: [142, 198, 242],  // ICE
    11: [52, 52, 56],     // BEDROCK
    12: [48, 116, 208],   // WATER (depth + biome tinted)
    13: [236, 92, 24],    // LAVA
    14: [108, 84, 52],    // OAK_LOG
    15: [164, 131, 80],   // OAK_PLANKS
    16: [72, 128, 52],    // OAK_LEAVES (biome tinted)
    17: [216, 212, 200],  // BIRCH_LOG
    18: [196, 178, 124],  // BIRCH_PLANKS
    19: [108, 152, 82],   // BIRCH_LEAVES
    20: [68, 50, 32],     // SPRUCE_LOG
    21: [114, 84, 52],    // SPRUCE_PLANKS
    22: [68, 102, 72],    // SPRUCE_LEAVES
    23: [92, 92, 92],     // COAL_ORE
    24: [148, 134, 124],  // IRON_ORE
    25: [184, 166, 94],   // GOLD_ORE
    26: [96, 186, 188],   // DIAMOND_ORE
    27: [156, 86, 86],    // REDSTONE_ORE
    28: [154, 112, 68],   // CRAFTING_TABLE
    29: [104, 104, 104],  // FURNACE
    30: [134, 104, 78],   // FURNACE_LIT
    31: [166, 118, 48],   // CHEST
    33: [182, 222, 232],  // GLASS
    34: [152, 92, 76],    // BRICKS
    35: [204, 62, 52],    // TNT
    36: [68, 128, 48],    // CACTUS
    40: [126, 178, 82],   // SUGAR_CANE
    42: [232, 232, 232],  // WOOL
    43: [34, 24, 48],     // OBSIDIAN
    44: [118, 56, 56],    // NETHERRACK
    45: [242, 206, 116],  // GLOWSTONE
    46: [132, 48, 216],   // PORTAL
    47: [148, 114, 68],   // OAK_DOOR_CLOSED
    48: [148, 114, 68],   // OAK_DOOR_OPEN
    49: [156, 124, 76],   // OAK_FENCE
    50: [164, 131, 80],   // OAK_SLAB
    51: [110, 110, 110],  // COBBLE_SLAB
    52: [184, 48, 48],    // BED
    53: [94, 116, 84],    // MOSSY_COBBLE
    55: [164, 131, 80],   // OAK_STAIRS
    56: [110, 110, 110],  // COBBLE_STAIRS
    57: [146, 112, 72],   // BOOKSHELF
    58: [66, 98, 164],    // LAPIS_ORE
    59: [72, 168, 98],    // EMERALD_ORE
    60: [218, 222, 158],  // END_STONE
    61: [96, 128, 108],   // END_PORTAL_FRAME
    62: [18, 22, 34],     // END_PORTAL
    63: [122, 42, 68],    // ENCHANTING_TABLE
    64: [104, 68, 42],    // FARMLAND
    65: [198, 178, 66],   // WHEAT
    71: [104, 78, 54],    // REDSTONE_LAMP
    72: [242, 204, 126],  // REDSTONE_LAMP_LIT
    73: [26, 18, 34],     // DRAGON_EGG
    74: [76, 76, 80],     // ANVIL
    75: [142, 128, 94],   // BREWING_STAND
    76: [68, 38, 44],     // NETHER_BRICK
    77: [146, 36, 46],    // NETHER_WART
    78: [84, 66, 56],     // SOUL_SAND
    79: [122, 122, 124],  // STONE_BRICKS
    80: [132, 138, 142],  // IRON_BARS
    81: [44, 42, 44],     // WITHER_SKULL_BLOCK
    84: [138, 124, 96],   // PISTON
    85: [126, 142, 92],   // STICKY_PISTON
    86: [164, 131, 80],   // PISTON_HEAD
    87: [158, 148, 146],  // REPEATER
    88: [36, 56, 58],     // ENDER_CHEST
    89: [118, 72, 52],    // JUKEBOX
    90: [118, 72, 52],    // NOTE_BLOCK
    91: [222, 176, 82],   // LANTERN
    92: [198, 118, 48],   // CAMPFIRE
    93: [146, 112, 66],   // OAK_TRAPDOOR
    96: [228, 228, 228],  // CARPET
    97: [66, 134, 58],    // LILY_PAD
    98: [116, 168, 56],   // BAMBOO
    107: [24, 98, 112],   // SCULK_SENSOR
    108: [24, 86, 98],    // SCULK_SHRIEKER
    109: [64, 68, 74],    // REINFORCED_DEEPSLATE
    126: [84, 84, 88],    // HOPPER
    127: [106, 106, 108], // OBSERVER
    128: [114, 114, 116], // DISPENSER
    129: [114, 114, 116], // DROPPER
    164: [154, 146, 144], // COMPARATOR
    189: [28, 62, 68],    // SCULK_CATALYST
    190: [94, 78, 44],    // JUNGLE_LOG
    191: [164, 122, 88],  // JUNGLE_PLANKS
    192: [64, 142, 42],   // JUNGLE_LEAVES (biome tinted)
    193: [122, 168, 52],  // MELON
    194: [104, 98, 90],   // ACACIA_LOG
    195: [176, 98, 54],   // ACACIA_PLANKS
    196: [132, 132, 58],  // ACACIA_LEAVES (biome tinted)
    197: [152, 94, 67],   // TERRACOTTA (Badlands strata tinted)
    198: [198, 108, 48],  // RED_SAND
    199: [74, 48, 54],    // CHERRY_LOG
    200: [226, 178, 176], // CHERRY_PLANKS
    201: [246, 182, 208], // CHERRY_LEAVES (fixed blossom pink)
    202: [142, 44, 48],   // CRIMSON_NYLIUM
    203: [108, 46, 62],   // CRIMSON_STEM
    204: [124, 54, 76],   // CRIMSON_PLANKS
    205: [136, 26, 36],   // CRIMSON_WART_BLOCK
    206: [244, 176, 86],  // SHROOMLIGHT
    207: [36, 132, 122],  // WARPED_NYLIUM
    208: [44, 102, 102],  // WARPED_STEM
    209: [46, 118, 116],  // WARPED_PLANKS
    210: [24, 136, 126],  // WARPED_WART_BLOCK
    211: [82, 82, 88],    // BASALT
    212: [176, 46, 38],   // WOOL_RED
    213: [60, 68, 170],   // WOOL_BLUE
    214: [94, 124, 22],   // WOOL_GREEN
    215: [249, 198, 40],  // WOOL_YELLOW
    216: [29, 29, 33],    // WOOL_BLACK
    217: [137, 50, 184],  // WOOL_PURPLE
    218: [22, 156, 157],  // WOOL_CYAN
    219: [207, 213, 214], // CONCRETE_WHITE
    220: [142, 33, 33],   // CONCRETE_RED
    221: [45, 47, 143],   // CONCRETE_BLUE
    222: [73, 91, 36],    // CONCRETE_GREEN
    223: [241, 175, 21],  // CONCRETE_YELLOW
    224: [16, 18, 24],    // CONCRETE_BLACK
    225: [100, 32, 156],  // CONCRETE_PURPLE
    226: [21, 119, 136],  // CONCRETE_CYAN
    227: [246, 208, 62],  // GOLD_BLOCK
    228: [216, 216, 216], // IRON_BLOCK
    229: [98, 224, 218],  // DIAMOND_BLOCK
    230: [68, 38, 44],    // NETHER_BRICK_FENCE
    231: [176, 46, 38],   // CARPET_RED
    232: [60, 68, 170],   // CARPET_BLUE
    233: [94, 124, 22],   // CARPET_GREEN
    234: [249, 198, 40],  // CARPET_YELLOW
    235: [29, 29, 33],    // CARPET_BLACK
    236: [137, 50, 184],  // CARPET_PURPLE
    237: [22, 156, 157],  // CARPET_CYAN
    238: [46, 208, 92],   // EMERALD_BLOCK
    239: [232, 192, 62],  // BELL
    240: [188, 154, 46],  // HAY_BALE
    241: [158, 132, 82],  // PATH_BLOCK
    242: [76, 76, 84],    // DEEPSLATE
    243: [78, 138, 144],  // DEEPSLATE_DIAMOND_ORE
    244: [62, 138, 86],   // DEEPSLATE_EMERALD_ORE
    245: [98, 128, 46],   // MOSS_BLOCK
    247: [96, 148, 52],   // DRIPLEAF
    249: [68, 68, 76],    // SMOOTH_BASALT
    250: [224, 224, 218], // CALCITE
    251: [148, 98, 206],  // AMETHYST_BLOCK
    252: [172, 118, 232], // AMETHYST_CLUSTER
    253: [18, 36, 42]     // SCULK
  };

  // ---------------------------------------------------------------------------
  // Utilities: HTML escaping, Base64 (browser + Node safe), clamping
  // ---------------------------------------------------------------------------

  function escHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function clampByte(v) {
    if (v <= 0) return 0;
    if (v >= 255) return 255;
    return v | 0;
  }

  var B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  var B64_LOOKUP = new Uint8Array(128);
  for (var bi = 0; bi < B64_CHARS.length; bi++) {
    B64_LOOKUP[B64_CHARS.charCodeAt(bi)] = bi;
  }

  function bytesToBase64(bytes) {
    if (!bytes || !bytes.length) return '';
    var len = bytes.length;
    var out = '';
    for (var i = 0; i < len; i += 3) {
      var b0 = bytes[i];
      var b1 = i + 1 < len ? bytes[i + 1] : 0;
      var b2 = i + 2 < len ? bytes[i + 2] : 0;
      var trip = (b0 << 16) | (b1 << 8) | b2;
      out += B64_CHARS[(trip >> 18) & 63];
      out += B64_CHARS[(trip >> 12) & 63];
      out += i + 1 < len ? B64_CHARS[(trip >> 6) & 63] : '=';
      out += i + 2 < len ? B64_CHARS[trip & 63] : '=';
    }
    return out;
  }

  function base64ToBytes(b64) {
    if (!b64 || typeof b64 !== 'string') return new Uint8Array(0);
    var clean = b64.replace(/[^A-Za-z0-9+/=]/g, '');
    var len = clean.length;
    if (len === 0) return new Uint8Array(0);
    var pad = 0;
    if (clean.charCodeAt(len - 1) === 61) pad++;
    if (len > 1 && clean.charCodeAt(len - 2) === 61) pad++;
    var outLen = ((len * 3) >> 2) - pad;
    if (outLen <= 0) return new Uint8Array(0);
    var out = new Uint8Array(outLen);
    var pos = 0;
    for (var i = 0; i < len; i += 4) {
      var c0 = B64_LOOKUP[clean.charCodeAt(i) & 127];
      var c1 = B64_LOOKUP[clean.charCodeAt(i + 1) & 127];
      var c2 = i + 2 < len ? B64_LOOKUP[clean.charCodeAt(i + 2) & 127] : 0;
      var c3 = i + 3 < len ? B64_LOOKUP[clean.charCodeAt(i + 3) & 127] : 0;
      var trip = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
      if (pos < outLen) out[pos++] = (trip >> 16) & 255;
      if (pos < outLen) out[pos++] = (trip >> 8) & 255;
      if (pos < outLen) out[pos++] = trip & 255;
    }
    return out;
  }

  function getBiomeEntry(biomeId) {
    var id = biomeId | 0;
    if (MC.BIOME_DATA && MC.BIOME_DATA[id]) return MC.BIOME_DATA[id];
    if (id >= 0 && id < FALLBACK_BIOME_DATA.length) return FALLBACK_BIOME_DATA[id];
    return FALLBACK_BIOME_DATA[2];
  }

  function getBiomeName(biomeId) {
    var entry = getBiomeEntry(biomeId);
    return (entry && entry.name) || 'Plains';
  }

  function getBlockMapColor(blockId, biomeId, y, meta, waterDepth, floorBlockId) {
    var b = blockId | 0;
    var biome = getBiomeEntry(biomeId);

    // Grass block: biome grassTint multiplied with bright neutral base
    if (b === 1) {
      var gt = (biome && biome.grassTint) || [0.57, 0.78, 0.35];
      return [
        clampByte(Math.round(gt[0] * 218)),
        clampByte(Math.round(gt[1] * 224)),
        clampByte(Math.round(gt[2] * 212))
      ];
    }

    // Biome-tinted foliage (Oak, Jungle, Acacia leaves)
    if (b === 16 || b === 192 || b === 196) {
      var ft = (biome && biome.foliageTint) || [0.47, 0.72, 0.25];
      var boost = b === 192 ? 1.06 : 0.96;
      return [
        clampByte(Math.round(ft[0] * 188 * boost)),
        clampByte(Math.round(ft[1] * 194 * boost)),
        clampByte(Math.round(ft[2] * 184 * boost))
      ];
    }

    // Water: biome tint + bathymetric water-depth shading + shallow seafloor blend
    if (b === 12) {
      var wt = (biome && biome.waterTint) || [0.22, 0.52, 0.86];
      var depth = Math.max(1, Math.min(32, waterDepth || 1));
      var depthFactor = Math.max(0.46, 1.0 - (depth - 1) * 0.022);
      var wr = wt[0] * 238 * depthFactor;
      var wg = wt[1] * 242 * depthFactor;
      var wb = wt[2] * 250 * depthFactor;
      if (depth <= 4 && floorBlockId && floorBlockId !== 12 && BLOCK_COLORS[floorBlockId]) {
        var fc = BLOCK_COLORS[floorBlockId];
        var blend = (5 - depth) * 0.11;
        wr = wr * (1 - blend) + fc[0] * blend;
        wg = wg * (1 - blend) + fc[1] * blend;
        wb = wb * (1 - blend) + fc[2] * blend;
      }
      return [clampByte(Math.round(wr)), clampByte(Math.round(wg)), clampByte(Math.round(wb))];
    }

    // Terracotta with Badlands strata banding
    if (b === 197) {
      var strataIdx = (meta && meta > 0 && meta < TERRACOTTA_PALETTE.length)
        ? meta
        : BADLANDS_STRATA[((y | 0) & 15)];
      var tc = TERRACOTTA_PALETTE[strataIdx] || TERRACOTTA_PALETTE[0];
      return [tc[0], tc[1], tc[2]];
    }

    var col = BLOCK_COLORS[b];
    if (col) return [col[0], col[1], col[2]];
    return [136, 136, 136];
  }

  // ---------------------------------------------------------------------------
  // Chunk Tile Encoder & Decoder (16x16 XZ)
  // ---------------------------------------------------------------------------

  function encodeChunkTile(chunk, world) {
    if (!chunk || !chunk.blocks) return null;
    var tx = chunk.cx | 0;
    var tz = chunk.cz | 0;
    var blocks = chunk.blocks;
    var metaArr = chunk.meta || null;
    var biomesArr = chunk.biomes || null;
    var dim = chunk.dimension || (world && world.dimension) || 'overworld';

    var surfaceRgb = new Uint8Array(CHUNK_X * CHUNK_Z * 3);
    var heightAndDepth = new Uint8Array(CHUNK_X * CHUNK_Z * 2);
    var biomesOut = new Uint8Array(CHUNK_X * CHUNK_Z);

    // In the Nether, avoid scanning the bedrock ceiling roof (y >= 120) so interior caverns show
    var scanTop = (dim === 'nether') ? Math.min(CHUNK_Y - 1, 116) : (CHUNK_Y - 1);

    for (var lz = 0; lz < CHUNK_Z; lz++) {
      for (var lx = 0; lx < CHUNK_X; lx++) {
        var cellIdx = (lz << 4) | lx;
        var biomeId = biomesArr ? (biomesArr[cellIdx] & 255) : 2;
        biomesOut[cellIdx] = biomeId;

        var topY = 0;
        var topBlock = 0;
        var topMeta = 0;
        var waterDepth = 0;
        var floorBlock = 0;

        for (var y = scanTop; y >= 0; y--) {
          var idx = (y << 8) | (lz << 4) | lx;
          var bid = blocks[idx] & 255;
          if (bid === 0 || NON_SURFACE_BLOCKS[bid]) continue;
          topY = y;
          topBlock = bid;
          topMeta = metaArr ? (metaArr[idx] & 255) : 0;
          if (bid === 12) {
            waterDepth = 1;
            for (var wy = y - 1; wy >= 0 && waterDepth < 255; wy--) {
              var wbid = blocks[(wy << 8) | (lz << 4) | lx] & 255;
              if (wbid === 12) {
                waterDepth++;
              } else {
                floorBlock = wbid;
                break;
              }
            }
          }
          break;
        }

        heightAndDepth[cellIdx] = topY & 255;
        heightAndDepth[256 + cellIdx] = waterDepth & 255;

        var rgb;
        if (topBlock === 0) {
          rgb = dim === 'end' ? [18, 16, 28] : [26, 30, 42];
        } else {
          rgb = getBlockMapColor(topBlock, biomeId, topY, topMeta, waterDepth, floorBlock);
        }

        var rgbIdx = cellIdx * 3;
        surfaceRgb[rgbIdx] = rgb[0];
        surfaceRgb[rgbIdx + 1] = rgb[1];
        surfaceRgb[rgbIdx + 2] = rgb[2];
      }
    }

    return {
      tx: tx,
      tz: tz,
      surface_b64: bytesToBase64(surfaceRgb),
      height_b64: bytesToBase64(heightAndDepth),
      biome_b64: bytesToBase64(biomesOut),
      surfaceRgb: surfaceRgb,
      heights: heightAndDepth.subarray(0, 256),
      waterDepths: heightAndDepth.subarray(256, 512),
      biomes: biomesOut,
      updatedAt: Date.now()
    };
  }

  function decodeTile(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var tx = raw.tx | 0;
    var tz = raw.tz | 0;

    var surfaceRgb = raw.surfaceRgb instanceof Uint8Array && raw.surfaceRgb.length >= 768
      ? raw.surfaceRgb
      : base64ToBytes(raw.surface_b64 || raw.surfaceB64 || '');
    if (surfaceRgb.length < 768) {
      var paddedRgb = new Uint8Array(768);
      paddedRgb.set(surfaceRgb.subarray(0, Math.min(768, surfaceRgb.length)));
      surfaceRgb = paddedRgb;
    }

    var heights;
    var waterDepths;
    if (raw.heights instanceof Uint8Array && raw.heights.length >= 256 &&
        raw.waterDepths instanceof Uint8Array && raw.waterDepths.length >= 256) {
      heights = raw.heights;
      waterDepths = raw.waterDepths;
    } else {
      var hdBytes = base64ToBytes(raw.height_b64 || raw.heightB64 || '');
      heights = new Uint8Array(256);
      waterDepths = new Uint8Array(256);
      if (hdBytes.length >= 256) {
        heights.set(hdBytes.subarray(0, 256));
      } else if (hdBytes.length > 0) {
        heights.set(hdBytes);
      }
      if (hdBytes.length >= 512) {
        waterDepths.set(hdBytes.subarray(256, 512));
      }
    }

    var biomes = raw.biomes instanceof Uint8Array && raw.biomes.length >= 256
      ? raw.biomes
      : base64ToBytes(raw.biome_b64 || raw.biomeB64 || '');
    if (biomes.length < 256) {
      var paddedBiomes = new Uint8Array(256);
      paddedBiomes.fill(2);
      if (biomes.length > 0) paddedBiomes.set(biomes.subarray(0, Math.min(256, biomes.length)));
      biomes = paddedBiomes;
    }

    return {
      tx: tx,
      tz: tz,
      surface_b64: raw.surface_b64 || raw.surfaceB64 || bytesToBase64(surfaceRgb),
      height_b64: raw.height_b64 || raw.heightB64 || '',
      biome_b64: raw.biome_b64 || raw.biomeB64 || '',
      surfaceRgb: surfaceRgb,
      heights: heights,
      waterDepths: waterDepths,
      biomes: biomes,
      updatedAt: Number(raw.updatedAt || raw.updated_at) || Date.now(),
      _cachedCanvas: null,
      _cacheDirty: true
    };
  }

  // ---------------------------------------------------------------------------
  // Dual-Mode Interactive Map Renderer (Top-Down Relief + Isometric 3D Shaded)
  // ---------------------------------------------------------------------------

  function drawMarkerIcon(ctx, icon, x, y, size, color) {
    ctx.save();
    ctx.translate(Math.round(x), Math.round(y));

    var s = Math.max(8, size);
    var half = s * 0.5;

    // Drop shadow diamond/badge
    ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
    ctx.fillRect(-half - 2, -half - 2, s + 4, s + 4);
    ctx.fillStyle = color || '#ffd54f';
    ctx.fillRect(-half, -half, s, s);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.32)';
    ctx.fillRect(-half, -half, s, 2);
    ctx.fillRect(-half, -half, 2, s);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.fillRect(-half, half - 2, s, 2);
    ctx.fillRect(half - 2, -half, 2, s);

    // Crisp inner pixel glyph
    ctx.fillStyle = '#181818';
    var u = Math.max(1.5, s / 8);
    if (icon === 'home') {
      ctx.beginPath();
      ctx.moveTo(0, -3 * u);
      ctx.lineTo(3 * u, 0);
      ctx.lineTo(2 * u, 0);
      ctx.lineTo(2 * u, 2.8 * u);
      ctx.lineTo(-2 * u, 2.8 * u);
      ctx.lineTo(-2 * u, 0);
      ctx.lineTo(-3 * u, 0);
      ctx.closePath();
      ctx.fill();
    } else if (icon === 'village') {
      ctx.fillRect(-3 * u, -1 * u, 2.5 * u, 3.5 * u);
      ctx.fillRect(0.5 * u, -2.2 * u, 2.5 * u, 4.7 * u);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(-2.2 * u, 0, u, u);
      ctx.fillRect(1.2 * u, -1 * u, u, u);
    } else if (icon === 'portal') {
      ctx.fillRect(-2.5 * u, -3 * u, 5 * u, 6 * u);
      ctx.fillStyle = '#b95cff';
      ctx.fillRect(-1.4 * u, -1.9 * u, 2.8 * u, 3.8 * u);
    } else if (icon === 'castle') {
      ctx.fillRect(-3 * u, -2.5 * u, 1.5 * u, 5 * u);
      ctx.fillRect(-0.75 * u, -2.5 * u, 1.5 * u, 5 * u);
      ctx.fillRect(1.5 * u, -2.5 * u, 1.5 * u, 5 * u);
      ctx.fillRect(-3 * u, -0.5 * u, 6 * u, 3 * u);
    } else if (icon === 'mine') {
      ctx.lineWidth = Math.max(1.5, u * 1.1);
      ctx.strokeStyle = '#181818';
      ctx.beginPath();
      ctx.moveTo(-2.5 * u, 2.5 * u);
      ctx.lineTo(2.2 * u, -2.2 * u);
      ctx.moveTo(-1.2 * u, -2.6 * u);
      ctx.lineTo(2.6 * u, -2.2 * u);
      ctx.lineTo(2.2 * u, 1.4 * u);
      ctx.stroke();
    } else {
      // 'pin'
      ctx.beginPath();
      ctx.arc(0, -0.6 * u, 2.2 * u, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillRect(-0.6 * u, 1 * u, 1.2 * u, 2.2 * u);
    }
    ctx.restore();
  }

  function createRenderer(canvas, opts) {
    opts = opts || {};
    var ctx = canvas ? canvas.getContext('2d') : null;
    var tiles = new Map(); // "tx,tz" -> decodedTile
    var markers = [];
    var pins = [];
    var spawn = { x: 0, z: 0 };

    var view = {
      mode: opts.mode === 'isometric' ? 'isometric' : 'topdown',
      centerX: Number(opts.centerX) || 0,
      centerZ: Number(opts.centerZ) || 0,
      zoom: Number(opts.zoom) || 2.0, // pixels per block (0.5 .. 8.0)
      showGrid: Boolean(opts.showGrid),
      showMarkers: opts.showMarkers !== false,
      showPlayers: opts.showPlayers !== false,
      hoveredMarkerId: null,
      selectedMarkerId: null,
      placingMarker: false,
      cursorWorld: null,
      animTime: 0
    };

    var callbacks = {
      onCursorMove: opts.onCursorMove || null,
      onMarkerClick: opts.onMarkerClick || null,
      onMapClick: opts.onMapClick || null,
      onViewChange: opts.onViewChange || null
    };

    var dragging = false;
    var dragMoved = false;
    var dragStartX = 0;
    var dragStartY = 0;
    var dragOriginCX = 0;
    var dragOriginCZ = 0;
    var width = 1;
    var height = 1;
    var dpr = 1;
    var rafId = null;
    var needsRender = true;
    var destroyed = false;

    function tileKey(tx, tz) {
      return (tx | 0) + ',' + (tz | 0);
    }

    function getHeightAtWorld(wx, wz) {
      var tx = wx >> 4;
      var tz = wz >> 4;
      var t = tiles.get(tx + ',' + tz);
      if (!t) return null;
      return t.heights[((wz & 15) << 4) | (wx & 15)];
    }

    function sampleWorldCell(wx, wz) {
      var ix = Math.floor(wx);
      var iz = Math.floor(wz);
      var tx = ix >> 4;
      var tz = iz >> 4;
      var t = tiles.get(tx + ',' + tz);
      if (!t) return null;
      var idx = ((iz & 15) << 4) | (ix & 15);
      return {
        x: ix,
        y: t.heights[idx],
        z: iz,
        waterDepth: t.waterDepths[idx],
        biomeId: t.biomes[idx],
        biomeName: getBiomeName(t.biomes[idx])
      };
    }

    function invalidateTileAndNeighbors(tx, tz) {
      for (var dz = -1; dz <= 1; dz++) {
        for (var dx = -1; dx <= 1; dx++) {
          var t = tiles.get((tx + dx) + ',' + (tz + dz));
          if (t) t._cacheDirty = true;
        }
      }
    }

    function setTile(rawTile) {
      var decoded = decodeTile(rawTile);
      if (!decoded) return null;
      tiles.set(tileKey(decoded.tx, decoded.tz), decoded);
      invalidateTileAndNeighbors(decoded.tx, decoded.tz);
      needsRender = true;
      return decoded;
    }

    function setTiles(list) {
      if (!Array.isArray(list)) return;
      for (var i = 0; i < list.length; i++) {
        var decoded = decodeTile(list[i]);
        if (decoded) {
          tiles.set(tileKey(decoded.tx, decoded.tz), decoded);
        }
      }
      tiles.forEach(function (t) { t._cacheDirty = true; });
      needsRender = true;
    }

    function clearTiles() {
      tiles.clear();
      needsRender = true;
    }

    function buildTopDownTileCanvas(tile) {
      if (typeof document === 'undefined') return null;
      var c = tile._cachedCanvas;
      if (!c) {
        c = document.createElement('canvas');
        c.width = CHUNK_X;
        c.height = CHUNK_Z;
        tile._cachedCanvas = c;
      }
      var tctx = c.getContext('2d');
      var img = tctx.createImageData(CHUNK_X, CHUNK_Z);
      var data = img.data;
      var wx0 = tile.tx * CHUNK_X;
      var wz0 = tile.tz * CHUNK_Z;

      for (var lz = 0; lz < CHUNK_Z; lz++) {
        for (var lx = 0; lx < CHUNK_X; lx++) {
          var i = (lz << 4) | lx;
          var r = tile.surfaceRgb[i * 3];
          var g = tile.surfaceRgb[i * 3 + 1];
          var b = tile.surfaceRgb[i * 3 + 2];
          var h = tile.heights[i];
          var wd = tile.waterDepths[i];

          if (wd > 0) {
            // Subtle bathymetric contour lines every 4 blocks of depth
            if ((wd & 3) === 0) {
              r = Math.round(r * 0.90);
              g = Math.round(g * 0.92);
              b = Math.round(b * 0.96);
            }
          } else {
            // Topographic NW -> SE hill-shading using cross-chunk heights
            var hN = lz > 0 ? tile.heights[((lz - 1) << 4) | lx] : getHeightAtWorld(wx0 + lx, wz0 + lz - 1);
            var hW = lx > 0 ? tile.heights[(lz << 4) | (lx - 1)] : getHeightAtWorld(wx0 + lx - 1, wz0 + lz);
            if (hN === null) hN = h;
            if (hW === null) hW = h;
            var slope = (h - hN) * 0.65 + (h - hW) * 0.55;
            var shade = 1.0 + Math.max(-0.28, Math.min(0.28, slope * 0.085));
            // Subtle elevation brightness cue
            var elevBoost = (h - SEA_LEVEL) * 0.0022;
            var mult = Math.max(0.62, Math.min(1.30, shade + elevBoost));
            r = clampByte(Math.round(r * mult));
            g = clampByte(Math.round(g * mult));
            b = clampByte(Math.round(b * mult));
          }

          var p = i * 4;
          data[p] = r;
          data[p + 1] = g;
          data[p + 2] = b;
          data[p + 3] = 255;
        }
      }
      tctx.putImageData(img, 0, 0);
      tile._cacheDirty = false;
      return c;
    }

    // Projection helpers (Top-Down and Isometric 3D)
    function worldToScreen(wx, wy, wz) {
      var hw = width * 0.5;
      var hh = height * 0.5;
      if (view.mode === 'topdown') {
        return {
          x: hw + (wx - view.centerX) * view.zoom,
          y: hh + (wz - view.centerZ) * view.zoom
        };
      }
      var dx = wx - view.centerX;
      var dz = wz - view.centerZ;
      var isoScale = view.zoom * 0.85;
      var hScale = view.zoom * 0.55;
      var yOff = ((wy !== undefined && wy !== null) ? wy : SEA_LEVEL) - SEA_LEVEL;
      return {
        x: hw + (dx - dz) * isoScale,
        y: hh + (dx + dz) * isoScale * 0.5 - yOff * hScale
      };
    }

    function screenToWorld(sx, sy) {
      var hw = width * 0.5;
      var hh = height * 0.5;
      if (view.mode === 'topdown') {
        return {
          x: view.centerX + (sx - hw) / view.zoom,
          z: view.centerZ + (sy - hh) / view.zoom
        };
      }
      var isoScale = view.zoom * 0.85;
      var ux = (sx - hw) / isoScale;
      var uy = (sy - hh) / (isoScale * 0.5);
      // Refine once using sampled surface elevation so isometric picking tracks mountains accurately!
      var approxX = view.centerX + (ux + uy) * 0.5;
      var approxZ = view.centerZ + (uy - ux) * 0.5;
      var cell = sampleWorldCell(approxX, approxZ);
      if (cell) {
        var hScale = view.zoom * 0.55;
        var yAdj = (cell.y - SEA_LEVEL) * hScale;
        var uy2 = (sy + yAdj - hh) / (isoScale * 0.5);
        return {
          x: view.centerX + (ux + uy2) * 0.5,
          z: view.centerZ + (uy2 - ux) * 0.5
        };
      }
      return { x: approxX, z: approxZ };
    }

    function renderTopDown() {
      ctx.imageSmoothingEnabled = false;
      var minWx = view.centerX - (width * 0.5) / view.zoom - 16;
      var maxWx = view.centerX + (width * 0.5) / view.zoom + 16;
      var minWz = view.centerZ - (height * 0.5) / view.zoom - 16;
      var maxWz = view.centerZ + (height * 0.5) / view.zoom + 16;

      var minTx = Math.floor(minWx / CHUNK_X);
      var maxTx = Math.floor(maxWx / CHUNK_X);
      var minTz = Math.floor(minWz / CHUNK_Z);
      var maxTz = Math.floor(maxWz / CHUNK_Z);

      var tilePx = CHUNK_X * view.zoom;

      tiles.forEach(function (tile) {
        if (tile.tx < minTx || tile.tx > maxTx || tile.tz < minTz || tile.tz > maxTz) return;
        if (tile._cacheDirty || !tile._cachedCanvas) {
          buildTopDownTileCanvas(tile);
        }
        var pt = worldToScreen(tile.tx * CHUNK_X, 0, tile.tz * CHUNK_Z);
        if (tile._cachedCanvas) {
          ctx.drawImage(
            tile._cachedCanvas,
            Math.floor(pt.x),
            Math.floor(pt.y),
            Math.ceil(tilePx) + 0.5,
            Math.ceil(tilePx) + 0.5
          );
        }
        if (view.showGrid && view.zoom >= 1.0) {
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
          ctx.lineWidth = 1;
          ctx.strokeRect(Math.floor(pt.x) + 0.5, Math.floor(pt.y) + 0.5, Math.ceil(tilePx), Math.ceil(tilePx));
        }
      });
    }

    function renderIsometric3D() {
      var isoScale = view.zoom * 0.85;
      var hScale = view.zoom * 0.55;
      var hw = width * 0.5;
      var hh = height * 0.5;

      // Collect visible tiles & sort back-to-front by (tx + tz)
      var visible = [];
      var margin = CHUNK_X * isoScale * 2.2 + 128 * hScale;
      tiles.forEach(function (tile) {
        var cx = tile.tx * CHUNK_X + 8;
        var cz = tile.tz * CHUNK_Z + 8;
        var dx = cx - view.centerX;
        var dz = cz - view.centerZ;
        var sx = hw + (dx - dz) * isoScale;
        var sy = hh + (dx + dz) * isoScale * 0.5;
        if (sx < -margin || sx > width + margin || sy < -margin || sy > height + margin) return;
        visible.push(tile);
      });

      visible.sort(function (a, b) {
        var da = a.tx + a.tz;
        var db = b.tx + b.tz;
        if (da !== db) return da - db;
        return a.tx - b.tx;
      });

      // Adaptive LOD stride so isometric 3D stays silky smooth even with 100+ chunks zoomed out
      var step = (view.zoom < 1.0 || visible.length > 90) ? 2 : 1;
      var halfW = isoScale * step;
      var halfH = isoScale * 0.5 * step;

      for (var ti = 0; ti < visible.length; ti++) {
        var tile = visible[ti];
        var wx0 = tile.tx * CHUNK_X;
        var wz0 = tile.tz * CHUNK_Z;

        for (var lz = 0; lz < CHUNK_Z; lz += step) {
          for (var lx = 0; lx < CHUNK_X; lx += step) {
            var idx = (lz << 4) | lx;
            var y = tile.heights[idx];
            var wd = tile.waterDepths[idx];
            var r = tile.surfaceRgb[idx * 3];
            var g = tile.surfaceRgb[idx * 3 + 1];
            var b = tile.surfaceRgb[idx * 3 + 2];

            var wx = wx0 + lx;
            var wz = wz0 + lz;
            var dx = wx - view.centerX;
            var dz = wz - view.centerZ;
            var sx = hw + (dx - dz) * isoScale;
            var sy = hh + (dx + dz) * isoScale * 0.5 - (y - SEA_LEVEL) * hScale;

            if (sx < -halfW * 2 || sx > width + halfW * 2 || sy < -64 || sy > height + 128) continue;

            // Neighbor heights for SW (z + step) and SE (x + step) cliff extrusion
            var hSouth = (lz + step < CHUNK_Z)
              ? tile.heights[((lz + step) << 4) | lx]
              : getHeightAtWorld(wx, wz + step);
            var hEast = (lx + step < CHUNK_X)
              ? tile.heights[(lz << 4) | (lx + step)]
              : getHeightAtWorld(wx + step, wz);

            var dropSouth = hSouth === null ? 4 : Math.max(0, y - hSouth);
            var dropEast = hEast === null ? 4 : Math.max(0, y - hEast);

            // Extrude SW face (left side, medium shadow)
            if (dropSouth > 0) {
              var extS = Math.min(dropSouth, 48) * hScale + 1;
              ctx.fillStyle = 'rgb(' +
                clampByte(Math.round(r * 0.72)) + ',' +
                clampByte(Math.round(g * 0.72)) + ',' +
                clampByte(Math.round(b * 0.74)) + ')';
              ctx.beginPath();
              ctx.moveTo(sx - halfW, sy);
              ctx.lineTo(sx, sy + halfH);
              ctx.lineTo(sx, sy + halfH + extS);
              ctx.lineTo(sx - halfW, sy + extS);
              ctx.closePath();
              ctx.fill();
            }

            // Extrude SE face (right side, deeper shadow)
            if (dropEast > 0) {
              var extE = Math.min(dropEast, 48) * hScale + 1;
              ctx.fillStyle = 'rgb(' +
                clampByte(Math.round(r * 0.55)) + ',' +
                clampByte(Math.round(g * 0.55)) + ',' +
                clampByte(Math.round(b * 0.58)) + ')';
              ctx.beginPath();
              ctx.moveTo(sx, sy + halfH);
              ctx.lineTo(sx + halfW, sy);
              ctx.lineTo(sx + halfW, sy + extE);
              ctx.lineTo(sx, sy + halfH + extE);
              ctx.closePath();
              ctx.fill();
            }

            // Top diamond face (sunlit with subtle height tint)
            var lift = 1.0 + Math.max(-0.14, Math.min(0.18, (y - SEA_LEVEL) * 0.0045));
            var tr = clampByte(Math.round(r * lift));
            var tg = clampByte(Math.round(g * lift));
            var tb = clampByte(Math.round(b * lift));
            if (wd > 0 && ((wd & 3) === 0)) {
              tr = clampByte(Math.round(tr * 0.92));
              tg = clampByte(Math.round(tg * 0.95));
              tb = clampByte(Math.round(tb * 1.04));
            }
            ctx.fillStyle = 'rgb(' + tr + ',' + tg + ',' + tb + ')';
            ctx.beginPath();
            ctx.moveTo(sx, sy - halfH - 0.35);
            ctx.lineTo(sx + halfW + 0.35, sy);
            ctx.lineTo(sx, sy + halfH + 0.35);
            ctx.lineTo(sx - halfW - 0.35, sy);
            ctx.closePath();
            ctx.fill();
          }
        }

        // Optional chunk border outline in Isometric mode
        if (view.showGrid) {
          var p0 = worldToScreen(wx0, SEA_LEVEL + 1, wz0);
          var p1 = worldToScreen(wx0 + CHUNK_X, SEA_LEVEL + 1, wz0);
          var p2 = worldToScreen(wx0 + CHUNK_X, SEA_LEVEL + 1, wz0 + CHUNK_Z);
          var p3 = worldToScreen(wx0, SEA_LEVEL + 1, wz0 + CHUNK_Z);
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(p0.x, p0.y);
          ctx.lineTo(p1.x, p1.y);
          ctx.lineTo(p2.x, p2.y);
          ctx.lineTo(p3.x, p3.y);
          ctx.closePath();
          ctx.stroke();
        }
      }
    }

    function renderOverlays() {
      // 1. World Spawn Indicator
      var spCell = sampleWorldCell(spawn.x, spawn.z);
      var spPt = worldToScreen(spawn.x, spCell ? spCell.y + 1 : SEA_LEVEL + 1, spawn.z);
      if (spPt.x >= -40 && spPt.x <= width + 40 && spPt.y >= -40 && spPt.y <= height + 40) {
        ctx.save();
        ctx.translate(Math.round(spPt.x), Math.round(spPt.y));
        ctx.fillStyle = 'rgba(0,0,0,0.65)';
        ctx.fillRect(-7, -7, 14, 14);
        ctx.fillStyle = '#55ff55';
        ctx.fillRect(-5, -5, 10, 10);
        ctx.fillStyle = '#183818';
        ctx.fillRect(-2, -2, 4, 4);
        ctx.restore();
      }

      // 2. Waypoint / Town Markers
      if (view.showMarkers && markers.length > 0) {
        for (var mi = 0; mi < markers.length; mi++) {
          var mk = markers[mi];
          var mp = worldToScreen(mk.x, mk.y, mk.z);
          if (mp.x < -60 || mp.x > width + 60 || mp.y < -60 || mp.y > height + 60) continue;
          var isHot = mk.id === view.hoveredMarkerId || mk.id === view.selectedMarkerId;
          var sz = isHot ? 20 : 16;
          drawMarkerIcon(ctx, mk.icon, mp.x, mp.y, sz, mk.color);

          // Label pill
          ctx.font = 'bold 11px monospace';
          var labelText = String(mk.label || 'Marker');
          var tw = ctx.measureText(labelText).width;
          var lx = Math.round(mp.x - tw * 0.5 - 5);
          var ly = Math.round(mp.y + sz * 0.5 + 4);
          ctx.fillStyle = isHot ? 'rgba(20, 26, 36, 0.94)' : 'rgba(12, 14, 20, 0.78)';
          ctx.fillRect(lx, ly, Math.ceil(tw) + 10, 16);
          ctx.strokeStyle = isHot ? (mk.color || '#ffd54f') : 'rgba(255,255,255,0.22)';
          ctx.lineWidth = 1;
          ctx.strokeRect(lx + 0.5, ly + 0.5, Math.ceil(tw) + 9, 15);
          ctx.fillStyle = '#ffffff';
          ctx.fillText(labelText, lx + 5, ly + 12);
        }
      }

      // 3. Animated Live Player Arrow Pins
      if (view.showPlayers && pins.length > 0) {
        var pulse = 0.5 + 0.5 * Math.sin(view.animTime * 0.005);
        for (var pi = 0; pi < pins.length; pi++) {
          var pin = pins[pi];
          var pp = worldToScreen(pin.x, pin.y + 1, pin.z);
          if (pp.x < -80 || pp.x > width + 80 || pp.y < -80 || pp.y > height + 80) continue;

          // Pulsing locator halo
          ctx.save();
          ctx.translate(pp.x, pp.y);
          ctx.beginPath();
          ctx.arc(0, 0, 10 + pulse * 6, 0, Math.PI * 2);
          ctx.strokeStyle = pin.isLocal
            ? ('rgba(85, 255, 130, ' + (0.65 - pulse * 0.45).toFixed(2) + ')')
            : ('rgba(80, 200, 255, ' + (0.65 - pulse * 0.45).toFixed(2) + ')');
          ctx.lineWidth = 2;
          ctx.stroke();

          // Directional arrow rotated to yaw (OpenVoxel: forward = (sin(yaw), -cos(yaw)))
          var rot = view.mode === 'isometric' ? ((pin.yaw || 0) + Math.PI * 0.25) : (pin.yaw || 0);
          ctx.rotate(rot);
          ctx.fillStyle = '#000000';
          ctx.beginPath();
          ctx.moveTo(0, -11);
          ctx.lineTo(8, 8);
          ctx.lineTo(0, 4);
          ctx.lineTo(-8, 8);
          ctx.closePath();
          ctx.fill();

          ctx.fillStyle = pin.isLocal ? '#62ff7c' : '#58d0ff';
          ctx.beginPath();
          ctx.moveTo(0, -8.5);
          ctx.lineTo(5.8, 6);
          ctx.lineTo(0, 2.8);
          ctx.lineTo(-5.8, 6);
          ctx.closePath();
          ctx.fill();
          ctx.restore();

          // Player username tag
          ctx.font = 'bold 11px monospace';
          var uname = String(pin.username || 'Player');
          var nw = ctx.measureText(uname).width;
          var nx = Math.round(pp.x - nw * 0.5 - 5);
          var ny = Math.round(pp.y - 28);
          ctx.fillStyle = 'rgba(10, 14, 18, 0.84)';
          ctx.fillRect(nx, ny, Math.ceil(nw) + 10, 16);
          ctx.strokeStyle = pin.isLocal ? '#62ff7c' : '#58d0ff';
          ctx.lineWidth = 1;
          ctx.strokeRect(nx + 0.5, ny + 0.5, Math.ceil(nw) + 9, 15);
          ctx.fillStyle = pin.isLocal ? '#c8ffd0' : '#d4f3ff';
          ctx.fillText(uname, nx + 5, ny + 12);
        }
      }

      // 4. Compass Rose (top-right)
      var cx = width - 38;
      var cy = 38;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.fillStyle = 'rgba(12, 16, 22, 0.78)';
      ctx.fillRect(-22, -22, 44, 44);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
      ctx.lineWidth = 1;
      ctx.strokeRect(-21.5, -21.5, 43, 43);
      var northAngle = view.mode === 'isometric' ? Math.PI * 0.25 : 0;
      ctx.rotate(northAngle);
      ctx.fillStyle = '#ff5555';
      ctx.beginPath();
      ctx.moveTo(0, -14);
      ctx.lineTo(4, 0);
      ctx.lineTo(-4, 0);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#cfd8dc';
      ctx.beginPath();
      ctx.moveTo(0, 14);
      ctx.lineTo(4, 0);
      ctx.lineTo(-4, 0);
      ctx.closePath();
      ctx.fill();
      ctx.rotate(-northAngle);
      ctx.font = 'bold 10px monospace';
      ctx.fillStyle = '#ff8a80';
      ctx.fillText('N', -3.5, -13);
      ctx.restore();

      // 5. Scale Bar (bottom-right)
      var blocksPerBar = view.zoom >= 4 ? 16 : (view.zoom >= 1.5 ? 32 : 64);
      var barPx = Math.round(blocksPerBar * view.zoom);
      var bx = width - barPx - 20;
      var by = height - 22;
      ctx.fillStyle = 'rgba(12, 16, 22, 0.78)';
      ctx.fillRect(bx - 6, by - 16, barPx + 12, 24);
      ctx.fillStyle = '#e0e0e0';
      ctx.fillRect(bx, by, barPx, 3);
      ctx.fillRect(bx, by - 4, 2, 7);
      ctx.fillRect(bx + barPx - 2, by - 4, 2, 7);
      ctx.font = '10px monospace';
      ctx.fillStyle = '#e0e0e0';
      ctx.fillText(blocksPerBar + ' blocks', bx + 2, by - 5);
    }

    function renderFrame(ts) {
      if (destroyed || !ctx) return;
      view.animTime = ts || Date.now();

      // Background void canvas
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#0d131a';
      ctx.fillRect(0, 0, width, height);

      // Subtle background grid lines
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.03)';
      ctx.lineWidth = 1;
      var bgStep = 32;
      for (var gx = 0; gx < width; gx += bgStep) {
        ctx.beginPath();
        ctx.moveTo(gx + 0.5, 0);
        ctx.lineTo(gx + 0.5, height);
        ctx.stroke();
      }
      for (var gy = 0; gy < height; gy += bgStep) {
        ctx.beginPath();
        ctx.moveTo(0, gy + 0.5);
        ctx.lineTo(width, gy + 0.5);
        ctx.stroke();
      }

      if (tiles.size === 0) {
        ctx.font = 'bold 14px monospace';
        ctx.fillStyle = '#8fa3b8';
        ctx.textAlign = 'center';
        ctx.fillText('Explore chunks in-world to paint the live map', width * 0.5, height * 0.5);
        ctx.textAlign = 'left';
      } else if (view.mode === 'isometric') {
        renderIsometric3D();
      } else {
        renderTopDown();
      }

      renderOverlays();
      ctx.restore();
      needsRender = false;
    }

    function loop(ts) {
      if (destroyed) return;
      if (needsRender || pins.length > 0) {
        renderFrame(ts);
      }
      if (typeof requestAnimationFrame === 'function') {
        rafId = requestAnimationFrame(loop);
      }
    }

    function resize() {
      if (!canvas) return;
      var rect = canvas.getBoundingClientRect();
      width = Math.max(1, Math.floor(rect.width || canvas.clientWidth || 800));
      height = Math.max(1, Math.floor(rect.height || canvas.clientHeight || 500));
      dpr = (typeof window !== 'undefined' && window.devicePixelRatio) ? Math.min(2, window.devicePixelRatio) : 1;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      needsRender = true;
    }

    function findMarkerAtScreen(sx, sy) {
      if (!view.showMarkers) return null;
      for (var i = markers.length - 1; i >= 0; i--) {
        var mk = markers[i];
        var pt = worldToScreen(mk.x, mk.y, mk.z);
        if (Math.abs(sx - pt.x) <= 14 && Math.abs(sy - pt.y) <= 14) {
          return mk;
        }
      }
      return null;
    }

    function onWheel(e) {
      e.preventDefault();
      var rect = canvas.getBoundingClientRect();
      var sx = e.clientX - rect.left;
      var sy = e.clientY - rect.top;
      var before = screenToWorld(sx, sy);
      var factor = e.deltaY < 0 ? 1.22 : (1 / 1.22);
      var nextZoom = Math.max(0.5, Math.min(8.0, view.zoom * factor));
      view.zoom = Math.round(nextZoom * 1000) / 1000;
      var after = screenToWorld(sx, sy);
      view.centerX += (before.x - after.x);
      view.centerZ += (before.z - after.z);
      needsRender = true;
      if (callbacks.onViewChange) callbacks.onViewChange(getViewState());
    }

    function onPointerDown(e) {
      if (e.button !== 0) return;
      dragging = true;
      dragMoved = false;
      dragStartX = e.clientX;
      dragStartY = e.clientY;
      dragOriginCX = view.centerX;
      dragOriginCZ = view.centerZ;
      if (canvas.setPointerCapture) {
        try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
      }
    }

    function onPointerMove(e) {
      var rect = canvas.getBoundingClientRect();
      var sx = e.clientX - rect.left;
      var sy = e.clientY - rect.top;

      if (dragging) {
        var ddx = e.clientX - dragStartX;
        var ddy = e.clientY - dragStartY;
        if (Math.abs(ddx) > 3 || Math.abs(ddy) > 3) dragMoved = true;
        if (view.mode === 'topdown') {
          view.centerX = dragOriginCX - ddx / view.zoom;
          view.centerZ = dragOriginCZ - ddy / view.zoom;
        } else {
          var isoScale = view.zoom * 0.85;
          var ux = -ddx / isoScale;
          var uy = -ddy / (isoScale * 0.5);
          view.centerX = dragOriginCX + (ux + uy) * 0.5;
          view.centerZ = dragOriginCZ + (uy - ux) * 0.5;
        }
        needsRender = true;
        if (callbacks.onViewChange) callbacks.onViewChange(getViewState());
        return;
      }

      var hitMk = findMarkerAtScreen(sx, sy);
      var nextHover = hitMk ? hitMk.id : null;
      if (nextHover !== view.hoveredMarkerId) {
        view.hoveredMarkerId = nextHover;
        needsRender = true;
      }
      canvas.style.cursor = view.placingMarker ? 'crosshair' : (hitMk ? 'pointer' : 'grab');

      var wpt = screenToWorld(sx, sy);
      var cell = sampleWorldCell(wpt.x, wpt.z);
      view.cursorWorld = cell || {
        x: Math.floor(wpt.x),
        y: null,
        z: Math.floor(wpt.z),
        biomeName: 'Unexplored'
      };
      if (callbacks.onCursorMove) callbacks.onCursorMove(view.cursorWorld);
    }

    function onPointerUp(e) {
      if (!dragging) return;
      dragging = false;
      var rect = canvas.getBoundingClientRect();
      var sx = e.clientX - rect.left;
      var sy = e.clientY - rect.top;
      if (!dragMoved) {
        var hitMk = findMarkerAtScreen(sx, sy);
        if (hitMk && !view.placingMarker) {
          view.selectedMarkerId = hitMk.id;
          needsRender = true;
          if (callbacks.onMarkerClick) callbacks.onMarkerClick(hitMk, { x: sx, y: sy });
        } else {
          var wpt = screenToWorld(sx, sy);
          var cell = sampleWorldCell(wpt.x, wpt.z);
          if (callbacks.onMapClick) {
            callbacks.onMapClick({
              x: Math.floor(wpt.x),
              y: cell ? cell.y : 64,
              z: Math.floor(wpt.z),
              biomeName: cell ? cell.biomeName : 'Unexplored'
            });
          }
        }
      }
    }

    if (canvas && canvas.addEventListener) {
      canvas.addEventListener('wheel', onWheel, { passive: false });
      canvas.addEventListener('pointerdown', onPointerDown);
      canvas.addEventListener('pointermove', onPointerMove);
      canvas.addEventListener('pointerup', onPointerUp);
      canvas.addEventListener('pointercancel', onPointerUp);
    }

    function getViewState() {
      return {
        mode: view.mode,
        centerX: view.centerX,
        centerZ: view.centerZ,
        zoom: view.zoom,
        showGrid: view.showGrid,
        tileCount: tiles.size
      };
    }

    function fitToTiles() {
      if (tiles.size === 0) return;
      var minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      tiles.forEach(function (t) {
        var x0 = t.tx * CHUNK_X;
        var z0 = t.tz * CHUNK_Z;
        if (x0 < minX) minX = x0;
        if (x0 + CHUNK_X > maxX) maxX = x0 + CHUNK_X;
        if (z0 < minZ) minZ = z0;
        if (z0 + CHUNK_Z > maxZ) maxZ = z0 + CHUNK_Z;
      });
      view.centerX = (minX + maxX) * 0.5;
      view.centerZ = (minZ + maxZ) * 0.5;
      var spanX = Math.max(32, maxX - minX);
      var spanZ = Math.max(32, maxZ - minZ);
      var fitZoom = Math.min((width * 0.78) / spanX, (height * 0.78) / spanZ);
      view.zoom = Math.max(0.5, Math.min(4.0, Math.round(fitZoom * 100) / 100));
      needsRender = true;
      if (callbacks.onViewChange) callbacks.onViewChange(getViewState());
    }

    resize();
    if (typeof requestAnimationFrame === 'function') {
      rafId = requestAnimationFrame(loop);
    }

    return {
      setTile: setTile,
      setTiles: setTiles,
      clearTiles: clearTiles,
      getTileCount: function () { return tiles.size; },
      setMarkers: function (list) { markers = Array.isArray(list) ? list.slice() : []; needsRender = true; },
      setPins: function (list) { pins = Array.isArray(list) ? list.slice() : []; needsRender = true; },
      setSpawn: function (x, z) { spawn.x = Number(x) || 0; spawn.z = Number(z) || 0; needsRender = true; },
      setMode: function (mode) {
        view.mode = mode === 'isometric' ? 'isometric' : 'topdown';
        needsRender = true;
        if (callbacks.onViewChange) callbacks.onViewChange(getViewState());
      },
      setZoom: function (z) {
        view.zoom = Math.max(0.5, Math.min(8.0, Number(z) || 2.0));
        needsRender = true;
        if (callbacks.onViewChange) callbacks.onViewChange(getViewState());
      },
      setCenter: function (x, z) {
        view.centerX = Number(x) || 0;
        view.centerZ = Number(z) || 0;
        needsRender = true;
        if (callbacks.onViewChange) callbacks.onViewChange(getViewState());
      },
      setShowGrid: function (flag) { view.showGrid = Boolean(flag); needsRender = true; },
      setPlacingMarker: function (flag) {
        view.placingMarker = Boolean(flag);
        if (canvas) canvas.style.cursor = view.placingMarker ? 'crosshair' : 'grab';
      },
      selectMarker: function (id) { view.selectedMarkerId = id || null; needsRender = true; },
      fitToTiles: fitToTiles,
      resize: resize,
      render: function () { renderFrame(Date.now()); },
      getViewState: getViewState,
      worldToScreen: worldToScreen,
      screenToWorld: screenToWorld,
      destroy: function () {
        destroyed = true;
        if (rafId !== null && typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(rafId);
        }
        if (canvas && canvas.removeEventListener) {
          canvas.removeEventListener('wheel', onWheel);
          canvas.removeEventListener('pointerdown', onPointerDown);
          canvas.removeEventListener('pointermove', onPointerMove);
          canvas.removeEventListener('pointerup', onPointerUp);
          canvas.removeEventListener('pointercancel', onPointerUp);
        }
      }
    };
  }

  // ---------------------------------------------------------------------------
  // World Sync State, Dirty Chunk Queue & API Client
  // ---------------------------------------------------------------------------

  var config = {
    apiBase: '',
    fetchFn: null,
    getAuthToken: null,
    getUser: null
  };

  var syncState = {
    worldId: null,
    worldName: 'OpenVoxel World',
    seed: 1,
    mode: 'default',
    isPublic: true,
    registeredWorldId: null,
    localTiles: new Map(),      // "tx,tz" -> decodedTile
    chunkSignatures: new Map(), // "tx,tz" -> quick version signature
    dirtyKeys: new Set(),       // "tx,tz" pending upload to server
    markers: [],
    pins: [],
    lastPinSentAt: 0,
    lastSyncAt: 0,
    syncing: false,
    autoSyncTimer: null,
    boundGame: null
  };

  function getFetch() {
    if (typeof config.fetchFn === 'function') return config.fetchFn;
    if (typeof fetch === 'function') return fetch;
    return null;
  }

  function getSignedInUser() {
    if (typeof config.getUser === 'function') return config.getUser();
    if (MC.Platform && typeof MC.Platform.getUser === 'function') {
      return MC.Platform.getUser();
    }
    if (MC.OnlinePlatform && typeof MC.OnlinePlatform.getUser === 'function') {
      return MC.OnlinePlatform.getUser();
    }
    return null;
  }

  function getAuthHeaders() {
    var headers = { 'Content-Type': 'application/json' };
    var token = null;
    if (typeof config.getAuthToken === 'function') {
      token = config.getAuthToken();
    } else if (MC.Platform && typeof MC.Platform.getToken === 'function') {
      token = MC.Platform.getToken();
    } else if (MC.OnlinePlatform && typeof MC.OnlinePlatform.getToken === 'function') {
      token = MC.OnlinePlatform.getToken();
    }
    if (token) {
      headers['Authorization'] = 'Bearer ' + token;
    }
    return headers;
  }

  function safeJsonParseMap(raw, fallback) {
    if (typeof raw !== 'string') return fallback;
    try {
      return JSON.parse(raw, function (k, v) {
        if (k === '__proto__' || k === 'constructor' || k === 'prototype') return undefined;
        return v;
      });
    } catch (_) {
      return fallback;
    }
  }

  function apiRequest(method, path, bodyObj) {
    var fn = getFetch();
    if (!fn) return Promise.resolve({ ok: false, offline: true, error: 'Fetch unavailable' });
    var url = (config.apiBase || '') + path;
    var init = {
      method: method,
      credentials: 'include',
      headers: method === 'POST' ? getAuthHeaders() : (function () {
        var h = {};
        var ah = getAuthHeaders();
        if (ah.Authorization) h.Authorization = ah.Authorization;
        return h;
      })()
    };
    if (bodyObj !== undefined) {
      init.body = JSON.stringify(bodyObj);
    }
    return Promise.resolve().then(function () {
      return fn(url, init);
    }).then(function (res) {
      var status = res ? res.status : 0;
      var readPromise = (res && typeof res.text === 'function')
        ? res.text().then(function (txt) { return txt ? safeJsonParseMap(txt, null) : null; })
        : (res && typeof res.json === 'function' ? res.json() : Promise.resolve(null));
      return readPromise.catch(function () { return null; }).then(function (raw) {
        var data = (raw && typeof raw === 'object' && !Array.isArray(raw))
          ? raw
          : { ok: false, error: 'Invalid response' };
        if ((!res || !res.ok) && data.ok !== false) data.ok = false;
        if (status === 503 || status === 502 || status === 504) data.offline = true;
        data._status = status;
        return data;
      });
    }).catch(function (err) {
      return { ok: false, offline: true, _status: 0, error: (err && err.message) || 'Network error' };
    });
  }

  function resolveWorldIdentity(game) {
    var meta = (game && game.currentWorldMeta) || null;
    var world = (game && game.world) || null;
    var seed = (world && world.seed) || (meta && meta.seed) || 1;
    var rawId = (meta && meta.id) || (game && game.currentWorldId) || ('local_' + Math.abs(seed | 0));
    var safeId = String(rawId).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64) || 'local_world';
    var name = (meta && meta.name) || 'OpenVoxel World';
    var mode = (world && world.worldMode) || (meta && meta.worldMode) || 'default';
    var sp = (game && game.player && game.player.spawnPos) || { x: 0, z: 0 };
    return {
      worldId: safeId,
      name: name,
      seed: seed,
      mode: mode,
      spawnX: Math.floor(sp.x || 0),
      spawnZ: Math.floor(sp.z || 0)
    };
  }

  function computeChunkSignature(chunk) {
    if (!chunk || !chunk.blocks) return '';
    // Fast deterministic sample across chunk surface & modification flag
    var b = chunk.blocks;
    var hash = (chunk.modified ? 1315423911 : 5381) ^ ((chunk.cx | 0) * 31) ^ ((chunk.cz | 0) * 131);
    for (var i = 0; i < b.length; i += 257) {
      hash = (Math.imul(hash, 33) ^ b[i]) | 0;
    }
    return (chunk.modified ? 'm:' : 'g:') + (hash >>> 0).toString(36);
  }

  function markChunkDirty(cx, cz) {
    var key = (cx | 0) + ',' + (cz | 0);
    syncState.chunkSignatures.delete(key);
    syncState.dirtyKeys.add(key);
  }

  function scanWorld(world, opts) {
    opts = opts || {};
    if (!world || !world.chunks) return { scanned: 0, updated: 0, totalTiles: syncState.localTiles.size };
    var scanned = 0;
    var updated = 0;
    var maxPerScan = opts.maxChunks || 256;

    world.chunks.forEach(function (chunk) {
      if (scanned >= maxPerScan) return;
      if (!chunk || !chunk.generated || !chunk.blocks) return;
      var key = (chunk.cx | 0) + ',' + (chunk.cz | 0);
      var sig = computeChunkSignature(chunk);
      if (!opts.force && syncState.chunkSignatures.get(key) === sig && syncState.localTiles.has(key)) {
        return;
      }
      scanned++;
      var tile = encodeChunkTile(chunk, world);
      if (tile) {
        syncState.localTiles.set(key, tile);
        syncState.chunkSignatures.set(key, sig);
        syncState.dirtyKeys.add(key);
        updated++;
      }
    });

    return {
      scanned: scanned,
      updated: updated,
      totalTiles: syncState.localTiles.size,
      dirtyCount: syncState.dirtyKeys.size
    };
  }

  function getLocalMarkerStorageKey(worldId) {
    return 'openvoxel_worldmap_markers_v1:' + (worldId || 'default');
  }

  function loadLocalMarkers(worldId) {
    try {
      if (typeof localStorage === 'undefined' || !localStorage) return [];
      var raw = localStorage.getItem(getLocalMarkerStorageKey(worldId));
      if (!raw) return [];
      var parsed = safeJsonParseMap(raw, null);
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  function saveLocalMarkers(worldId, list) {
    try {
      if (typeof localStorage === 'undefined' || !localStorage) return;
      localStorage.setItem(getLocalMarkerStorageKey(worldId), JSON.stringify(list.slice(0, 50)));
    } catch (_) {}
  }

  function registerWorldOnServer(meta) {
    return apiRequest('POST', '/api/worldmap', {
      action: 'register_world',
      worldId: meta.worldId,
      name: meta.name,
      seed: meta.seed,
      mode: meta.mode,
      isPublic: syncState.isPublic,
      spawnX: meta.spawnX || 0,
      spawnZ: meta.spawnZ || 0
    }).then(function (res) {
      if (res && res.ok && res.world) {
        syncState.registeredWorldId = res.world.worldId;
        syncState.isPublic = Boolean(res.world.isPublic);
      }
      return res;
    });
  }

  function uploadDirtyBatch(worldId, maxTiles) {
    var limit = Math.min(MAX_UPLOAD_BATCH, maxTiles || MAX_UPLOAD_BATCH);
    var batchKeys = [];
    var payloadTiles = [];
    syncState.dirtyKeys.forEach(function (key) {
      if (batchKeys.length >= limit) return;
      var t = syncState.localTiles.get(key);
      if (!t) {
        syncState.dirtyKeys.delete(key);
        return;
      }
      batchKeys.push(key);
      payloadTiles.push({
        tx: t.tx,
        tz: t.tz,
        surface_b64: t.surface_b64,
        height_b64: t.height_b64,
        biome_b64: t.biome_b64
      });
    });

    if (payloadTiles.length === 0) {
      return Promise.resolve({ ok: true, uploaded: 0 });
    }

    return apiRequest('POST', '/api/worldmap', {
      action: 'upload_tiles',
      worldId: worldId,
      tiles: payloadTiles
    }).then(function (res) {
      if (res && res.ok) {
        for (var i = 0; i < batchKeys.length; i++) {
          syncState.dirtyKeys.delete(batchKeys[i]);
        }
      }
      return res;
    });
  }

  function sendPlayerHeartbeat(game, worldId, force) {
    if (!game || !game.player) return Promise.resolve({ ok: false, skipped: true });
    var now = Date.now();
    if (!force && now - syncState.lastPinSentAt < PIN_HEARTBEAT_INTERVAL_MS) {
      return Promise.resolve({ ok: true, throttled: true });
    }
    syncState.lastPinSentAt = now;
    return apiRequest('POST', '/api/worldmap', {
      action: 'heartbeat_pin',
      worldId: worldId,
      x: Number(game.player.x) || 0,
      y: Number(game.player.y) || 64,
      z: Number(game.player.z) || 0,
      yaw: Number(game.player.yaw) || 0,
      dimension: (game.world && game.world.dimension) || 'overworld'
    });
  }

  function syncNow(game, opts) {
    opts = opts || {};
    var targetGame = game || syncState.boundGame;
    if (!targetGame || !targetGame.world) {
      return Promise.resolve({ ok: false, error: 'No active world loaded' });
    }
    var meta = resolveWorldIdentity(targetGame);
    if (syncState.worldId !== meta.worldId) {
      syncState.worldId = meta.worldId;
      syncState.worldName = meta.name;
      syncState.seed = meta.seed;
      syncState.mode = meta.mode;
      syncState.registeredWorldId = null;
      syncState.localTiles.clear();
      syncState.chunkSignatures.clear();
      syncState.dirtyKeys.clear();
      syncState.markers = loadLocalMarkers(meta.worldId);
    }

    scanWorld(targetGame.world, { force: Boolean(opts.forceScan) });

    var user = getSignedInUser();
    if (!user && !config.getAuthToken) {
      return Promise.resolve({
        ok: true,
        offline: true,
        localTileCount: syncState.localTiles.size,
        worldId: meta.worldId
      });
    }

    if (opts.fromAutoTimer && syncState.backoffUntil && Date.now() < syncState.backoffUntil) {
      return Promise.resolve({ ok: false, offline: true, throttled: true, error: 'Sync backoff active' });
    }
    if (syncState.syncing) {
      return Promise.resolve({ ok: true, busy: true });
    }
    syncState.syncing = true;

    var regPromise = (syncState.registeredWorldId === meta.worldId && !opts.forceRegister)
      ? Promise.resolve({ ok: true })
      : registerWorldOnServer(meta);

    return regPromise
      .then(function (regRes) {
        if (!regRes || !regRes.ok) return regRes;
        return uploadDirtyBatch(meta.worldId, MAX_UPLOAD_BATCH).then(function (upRes) {
          return sendPlayerHeartbeat(targetGame, meta.worldId, Boolean(opts.forcePin)).then(function () {
            syncState.lastSyncAt = Date.now();
            return upRes;
          });
        });
      })
      .then(function (finalRes) {
        syncState.syncing = false;
        if (finalRes && finalRes.ok) {
          syncState.consecutiveFailures = 0;
          syncState.backoffUntil = 0;
        } else if (finalRes && (finalRes.offline || finalRes._status >= 500 || finalRes._status === 401 || finalRes._status === 403 || finalRes._status === 429)) {
          syncState.consecutiveFailures = (syncState.consecutiveFailures || 0) + 1;
          var delay = Math.min(5 * 60 * 1000, AUTO_SYNC_INTERVAL_MS * Math.pow(2, Math.min(5, syncState.consecutiveFailures - 1)));
          syncState.backoffUntil = Date.now() + delay;
        }
        return finalRes;
      }, function (err) {
        syncState.syncing = false;
        return { ok: false, error: (err && err.message) || 'Sync failed' };
      });
  }

  function startAutoSync(game) {
    stopAutoSync();
    syncState.boundGame = game || null;
    if (!game) return;
    syncState.autoSyncTimer = setInterval(function () {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (syncState.boundGame && syncState.boundGame.world) {
        syncNow(syncState.boundGame, { fromAutoTimer: true }).catch(function () {});
      }
    }, AUTO_SYNC_INTERVAL_MS);
    if (syncState.autoSyncTimer && typeof syncState.autoSyncTimer.unref === 'function') {
      syncState.autoSyncTimer.unref();
    }
  }

  function stopAutoSync() {
    if (syncState.autoSyncTimer !== null) {
      clearInterval(syncState.autoSyncTimer);
      syncState.autoSyncTimer = null;
    }
  }

  // ---------------------------------------------------------------------------
  // In-Game Fullscreen Minecraft-Styled Modal Overlay
  // ---------------------------------------------------------------------------

  var modalEl = null;
  var modalRenderer = null;
  var modalKeyHandler = null;
  var modalResizeHandler = null;
  var modalRefreshTimer = null;
  var modalGame = null;
  var modalStyleInjected = false;

  function injectModalStyles() {
    if (modalStyleInjected || typeof document === 'undefined') return;
    modalStyleInjected = true;
    var st = document.createElement('style');
    st.id = 'ov-worldmap-styles';
    st.textContent = [
      '#ov-worldmap-modal{position:fixed;inset:0;z-index:9500;background:rgba(8,11,16,0.94);display:flex;flex-direction:column;color:#f0f4f8;font-family:var(--mc-font,monospace);}',
      '#ov-worldmap-modal *{box-sizing:border-box;border-radius:0!important;}',
      '.ov-wm-bar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 12px;background:#262b33;border-bottom:3px solid #12151a;box-shadow:inset 0 2px 0 #3f4754;}',
      '.ov-wm-title{font-size:15px;font-weight:700;color:#80ff55;text-shadow:2px 2px 0 #000;margin-right:8px;}',
      '.ov-wm-pill{font-size:11px;padding:3px 7px;background:#161a20;border:2px solid #485262;color:#b8c7d9;}',
      '.ov-wm-btn{padding:6px 10px;background:#59606c;color:#fff;border:2px solid #1b1e24;box-shadow:inset 2px 2px 0 #7b8494,inset -2px -2px 0 #3b4048;cursor:pointer;font-size:12px;font-weight:700;text-shadow:1px 1px 0 #000;}',
      '.ov-wm-btn:hover{background:#6c7585;color:#ffffa0;}',
      '.ov-wm-btn.active{background:#3c8527;box-shadow:inset 2px 2px 0 #62b846,inset -2px -2px 0 #265918;}',
      '.ov-wm-btn.danger{background:#8f2e2e;box-shadow:inset 2px 2px 0 #b84a4a,inset -2px -2px 0 #5e1b1b;}',
      '.ov-wm-spacer{flex:1;}',
      '.ov-wm-body{flex:1;display:flex;min-height:0;position:relative;}',
      '.ov-wm-side{width:270px;background:#1a1e24;border-right:3px solid #0e1116;display:flex;flex-direction:column;overflow:hidden;}',
      '.ov-wm-tabs{display:flex;border-bottom:2px solid #0e1116;}',
      '.ov-wm-tab{flex:1;padding:8px 6px;background:#222830;color:#9eb0c4;border:none;border-right:1px solid #0e1116;cursor:pointer;font-size:11px;font-weight:700;}',
      '.ov-wm-tab.active{background:#313946;color:#ffffa0;box-shadow:inset 0 -3px 0 #62ff7c;}',
      '.ov-wm-list{flex:1;overflow-y:auto;padding:8px;display:flex;flex-direction:column;gap:6px;}',
      '.ov-wm-item{padding:7px 8px;background:#242a33;border:2px solid #353e4b;cursor:pointer;font-size:12px;display:flex;align-items:center;gap:8px;}',
      '.ov-wm-item:hover{border-color:#80ff55;background:#2b3340;}',
      '.ov-wm-canvas-wrap{flex:1;position:relative;overflow:hidden;background:#0d131a;}',
      '.ov-wm-canvas{width:100%;height:100%;display:block;image-rendering:pixelated;}',
      '.ov-wm-hud{position:absolute;left:12px;bottom:12px;background:rgba(12,16,22,0.88);border:2px solid #414c5c;padding:6px 10px;font-size:12px;color:#dbe7f5;pointer-events:none;}',
      '.ov-wm-zoom{position:absolute;right:12px;bottom:48px;display:flex;flex-direction:column;gap:4px;}',
      '.ov-wm-form{padding:8px;background:#20252e;border-top:2px solid #384252;display:flex;flex-direction:column;gap:6px;}',
      '.ov-wm-input{width:100%;padding:5px 7px;background:#11151b;color:#fff;border:2px solid #485262;font-size:12px;}',
      '.ov-wm-toast{position:absolute;top:12px;left:50%;transform:translateX(-50%);background:#1f3d1a;border:2px solid #62ff7c;color:#e8ffe8;padding:6px 12px;font-size:12px;z-index:20;display:none;}',
      '@media (max-width:760px){.ov-wm-side{display:none;}}'
    ].join('\n');
    document.head.appendChild(st);
  }

  function getShareUrl(worldId) {
    var base = (typeof window !== 'undefined' && window.location && window.location.origin && window.location.origin !== 'null')
      ? window.location.origin
      : '';
    return base + '/map?world=' + encodeURIComponent(worldId || '');
  }

  function openModal(game) {
    if (typeof document === 'undefined') return false;
    closeModal();
    injectModalStyles();

    modalGame = game || syncState.boundGame || null;
    if (document.pointerLockElement && typeof document.exitPointerLock === 'function') {
      try { document.exitPointerLock(); } catch (_) {}
    }

    var meta = resolveWorldIdentity(modalGame);
    if (syncState.worldId !== meta.worldId) {
      syncState.worldId = meta.worldId;
      syncState.worldName = meta.name;
      syncState.seed = meta.seed;
      syncState.mode = meta.mode;
      syncState.localTiles.clear();
      syncState.chunkSignatures.clear();
      syncState.dirtyKeys.clear();
      syncState.markers = loadLocalMarkers(meta.worldId);
    }

    if (modalGame && modalGame.world) {
      scanWorld(modalGame.world);
    }

    var root = document.createElement('div');
    root.id = 'ov-worldmap-modal';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-label', 'OpenVoxel Live World Map');

    var user = getSignedInUser();
    var isSignedIn = Boolean(user);

    root.innerHTML =
      '<div class="ov-wm-bar">' +
        '<span class="ov-wm-title">WORLD MAP</span>' +
        '<span class="ov-wm-pill" id="ov-wm-world-badge"></span>' +
        '<button type="button" class="ov-wm-btn active" id="ov-wm-mode-top">Top-Down</button>' +
        '<button type="button" class="ov-wm-btn" id="ov-wm-mode-iso">Isometric 3D</button>' +
        '<button type="button" class="ov-wm-btn" id="ov-wm-grid">Grid</button>' +
        '<button type="button" class="ov-wm-btn" id="ov-wm-center">Center</button>' +
        '<button type="button" class="ov-wm-btn" id="ov-wm-add-mk">+ Marker</button>' +
        (isSignedIn
          ? '<button type="button" class="ov-wm-btn" id="ov-wm-vis"></button>' +
            '<button type="button" class="ov-wm-btn" id="ov-wm-sync">Sync</button>'
          : '') +
        '<button type="button" class="ov-wm-btn" id="ov-wm-share">Share URL</button>' +
        '<span class="ov-wm-spacer"></span>' +
        '<button type="button" class="ov-wm-btn danger" id="ov-wm-close">Close [M]</button>' +
      '</div>' +
      '<div class="ov-wm-body">' +
        '<aside class="ov-wm-side">' +
          '<div class="ov-wm-tabs">' +
            '<button type="button" class="ov-wm-tab active" data-tab="markers">Markers</button>' +
            '<button type="button" class="ov-wm-tab" data-tab="players">Players</button>' +
          '</div>' +
          '<div class="ov-wm-list" id="ov-wm-side-list"></div>' +
          '<div class="ov-wm-form" id="ov-wm-mk-form" style="display:none;">' +
            '<div style="font-size:11px;color:#ffffa0;">Click map or enter coords:</div>' +
            '<input class="ov-wm-input" id="ov-wm-mk-label" maxlength="48" placeholder="Waypoint name (e.g. Base)" />' +
            '<div style="display:flex;gap:4px;">' +
              '<select class="ov-wm-input" id="ov-wm-mk-icon">' +
                '<option value="home">Home</option>' +
                '<option value="village">Village</option>' +
                '<option value="portal">Portal</option>' +
                '<option value="castle">Castle</option>' +
                '<option value="mine">Mine</option>' +
                '<option value="pin" selected>Pin</option>' +
              '</select>' +
              '<input class="ov-wm-input" id="ov-wm-mk-color" type="color" value="#ffd54f" style="width:46px;padding:2px;" />' +
            '</div>' +
            '<div style="display:flex;gap:4px;">' +
              '<input class="ov-wm-input" id="ov-wm-mk-x" type="number" placeholder="X" />' +
              '<input class="ov-wm-input" id="ov-wm-mk-y" type="number" placeholder="Y" />' +
              '<input class="ov-wm-input" id="ov-wm-mk-z" type="number" placeholder="Z" />' +
            '</div>' +
            '<div style="display:flex;gap:4px;">' +
              '<button type="button" class="ov-wm-btn active" id="ov-wm-mk-save" style="flex:1;">Save Marker</button>' +
              '<button type="button" class="ov-wm-btn" id="ov-wm-mk-cancel">Cancel</button>' +
            '</div>' +
          '</div>' +
        '</aside>' +
        '<div class="ov-wm-canvas-wrap">' +
          '<canvas class="ov-wm-canvas" id="ov-wm-canvas"></canvas>' +
          '<div class="ov-wm-toast" id="ov-wm-toast"></div>' +
          '<div class="ov-wm-hud" id="ov-wm-hud">X: 0  Y: --  Z: 0  |  Biome: --</div>' +
          '<div class="ov-wm-zoom">' +
            '<button type="button" class="ov-wm-btn" id="ov-wm-zin">+</button>' +
            '<button type="button" class="ov-wm-btn" id="ov-wm-zout">-</button>' +
            '<button type="button" class="ov-wm-btn" id="ov-wm-zfit">Fit</button>' +
          '</div>' +
        '</div>' +
      '</div>';

    document.body.appendChild(root);
    modalEl = root;

    var badgeEl = root.querySelector('#ov-wm-world-badge');
    var hudEl = root.querySelector('#ov-wm-hud');
    var toastEl = root.querySelector('#ov-wm-toast');
    var sideListEl = root.querySelector('#ov-wm-side-list');
    var mkFormEl = root.querySelector('#ov-wm-mk-form');
    var visBtn = root.querySelector('#ov-wm-vis');
    var canvas = root.querySelector('#ov-wm-canvas');
    var activeTab = 'markers';
    var toastTimer = null;

    function showToast(msg) {
      if (!toastEl) return;
      toastEl.textContent = String(msg || '');
      toastEl.style.display = 'block';
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(function () {
        if (toastEl) toastEl.style.display = 'none';
      }, 2600);
    }

    function updateHeaderBadge() {
      if (!badgeEl) return;
      var count = modalRenderer ? modalRenderer.getTileCount() : syncState.localTiles.size;
      badgeEl.textContent = meta.name + ' (' + count + ' chunks)';
      if (visBtn) {
        visBtn.textContent = syncState.isPublic ? 'Public Map' : 'Private Map';
        visBtn.className = 'ov-wm-btn' + (syncState.isPublic ? ' active' : '');
      }
    }

    function getAllPins() {
      var list = syncState.pins.slice();
      if (modalGame && modalGame.player) {
        var localName = (user && user.username) || 'You';
        var localId = (user && user.id) || '__local__';
        var replaced = false;
        for (var i = 0; i < list.length; i++) {
          if (list[i].userId === localId) {
            list[i] = {
              userId: localId,
              username: localName,
              x: modalGame.player.x || 0,
              y: modalGame.player.y || 64,
              z: modalGame.player.z || 0,
              yaw: modalGame.player.yaw || 0,
              dimension: (modalGame.world && modalGame.world.dimension) || 'overworld',
              isLocal: true
            };
            replaced = true;
            break;
          }
        }
        if (!replaced) {
          list.unshift({
            userId: localId,
            username: localName,
            x: modalGame.player.x || 0,
            y: modalGame.player.y || 64,
            z: modalGame.player.z || 0,
            yaw: modalGame.player.yaw || 0,
            dimension: (modalGame.world && modalGame.world.dimension) || 'overworld',
            isLocal: true
          });
        }
      }
      return list;
    }

    function renderSidebar() {
      if (!sideListEl) return;
      sideListEl.innerHTML = '';
      if (activeTab === 'markers') {
        if (syncState.markers.length === 0) {
          var empty = document.createElement('div');
          empty.style.cssText = 'color:#8a9cb0;font-size:12px;padding:10px;';
          empty.textContent = 'No markers yet. Click "+ Marker" to pin bases, villages, or portals.';
          sideListEl.appendChild(empty);
          return;
        }
        for (var i = 0; i < syncState.markers.length; i++) {
          (function (mk) {
            var row = document.createElement('div');
            row.className = 'ov-wm-item';
            var dot = document.createElement('span');
            dot.style.cssText = 'width:10px;height:10px;flex-shrink:0;border:1px solid #000;background:' + (HEX_COLOR_RE.test(mk.color) ? mk.color : '#ffd54f') + ';';
            var info = document.createElement('div');
            info.style.cssText = 'flex:1;min-width:0;';
            var nm = document.createElement('div');
            nm.style.cssText = 'font-weight:700;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
            nm.textContent = mk.label;
            var sub = document.createElement('div');
            sub.style.cssText = 'font-size:10px;color:#9eb0c4;';
            sub.textContent = '[' + mk.icon + '] ' + mk.x + ', ' + mk.y + ', ' + mk.z;
            info.appendChild(nm);
            info.appendChild(sub);

            var delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'ov-wm-btn danger';
            delBtn.style.cssText = 'padding:2px 6px;font-size:10px;';
            delBtn.textContent = 'X';
            delBtn.addEventListener('click', function (ev) {
              ev.stopPropagation();
              deleteMarker(mk.id).then(function () {
                if (modalRenderer) modalRenderer.setMarkers(syncState.markers);
                renderSidebar();
                showToast('Marker removed');
              });
            });

            row.appendChild(dot);
            row.appendChild(info);
            row.appendChild(delBtn);
            row.addEventListener('click', function () {
              if (modalRenderer) {
                modalRenderer.setCenter(mk.x, mk.z);
                modalRenderer.selectMarker(mk.id);
              }
            });
            sideListEl.appendChild(row);
          })(syncState.markers[i]);
        }
      } else {
        var allPins = getAllPins();
        if (allPins.length === 0) {
          var emptyP = document.createElement('div');
          emptyP.style.cssText = 'color:#8a9cb0;font-size:12px;padding:10px;';
          emptyP.textContent = 'No live players active.';
          sideListEl.appendChild(emptyP);
          return;
        }
        for (var j = 0; j < allPins.length; j++) {
          (function (p) {
            var row = document.createElement('div');
            row.className = 'ov-wm-item';
            var info = document.createElement('div');
            info.style.cssText = 'flex:1;';
            var nm = document.createElement('div');
            nm.style.cssText = 'font-weight:700;color:' + (p.isLocal ? '#80ff55' : '#58d0ff') + ';';
            nm.textContent = p.username + (p.isLocal ? ' (You)' : '');
            var sub = document.createElement('div');
            sub.style.cssText = 'font-size:10px;color:#9eb0c4;';
            sub.textContent = Math.floor(p.x) + ', ' + Math.floor(p.y) + ', ' + Math.floor(p.z) + ' (' + (p.dimension || 'overworld') + ')';
            info.appendChild(nm);
            info.appendChild(sub);
            row.appendChild(info);
            row.addEventListener('click', function () {
              if (modalRenderer) modalRenderer.setCenter(p.x, p.z);
            });
            sideListEl.appendChild(row);
          })(allPins[j]);
        }
      }
    }

    var startX = (modalGame && modalGame.player) ? (modalGame.player.x || 0) : meta.spawnX;
    var startZ = (modalGame && modalGame.player) ? (modalGame.player.z || 0) : meta.spawnZ;

    modalRenderer = createRenderer(canvas, {
      mode: 'topdown',
      centerX: startX,
      centerZ: startZ,
      zoom: 2.5,
      onCursorMove: function (cell) {
        if (!hudEl || !cell) return;
        var yText = cell.y !== null && cell.y !== undefined ? String(cell.y) : '--';
        hudEl.textContent = 'X: ' + cell.x + '  Y: ' + yText + '  Z: ' + cell.z + '  |  Biome: ' + cell.biomeName;
      },
      onMapClick: function (pt) {
        if (mkFormEl && mkFormEl.style.display !== 'none') {
          root.querySelector('#ov-wm-mk-x').value = String(pt.x);
          root.querySelector('#ov-wm-mk-y').value = String(pt.y);
          root.querySelector('#ov-wm-mk-z').value = String(pt.z);
          showToast('Picked ' + pt.x + ', ' + pt.y + ', ' + pt.z);
        }
      },
      onMarkerClick: function (mk) {
        showToast(mk.label + ' (' + mk.x + ', ' + mk.y + ', ' + mk.z + ')');
      }
    });

    modalRenderer.setSpawn(meta.spawnX, meta.spawnZ);
    syncState.localTiles.forEach(function (t) { modalRenderer.setTile(t); });
    modalRenderer.setMarkers(syncState.markers);
    modalRenderer.setPins(getAllPins());
    updateHeaderBadge();
    renderSidebar();

    // Wire toolbar controls
    var topBtn = root.querySelector('#ov-wm-mode-top');
    var isoBtn = root.querySelector('#ov-wm-mode-iso');
    topBtn.addEventListener('click', function () {
      modalRenderer.setMode('topdown');
      topBtn.classList.add('active');
      isoBtn.classList.remove('active');
    });
    isoBtn.addEventListener('click', function () {
      modalRenderer.setMode('isometric');
      isoBtn.classList.add('active');
      topBtn.classList.remove('active');
    });

    var gridBtn = root.querySelector('#ov-wm-grid');
    gridBtn.addEventListener('click', function () {
      var next = !modalRenderer.getViewState().showGrid;
      modalRenderer.setShowGrid(next);
      gridBtn.classList.toggle('active', next);
    });

    root.querySelector('#ov-wm-center').addEventListener('click', function () {
      var cx = (modalGame && modalGame.player) ? (modalGame.player.x || 0) : meta.spawnX;
      var cz = (modalGame && modalGame.player) ? (modalGame.player.z || 0) : meta.spawnZ;
      modalRenderer.setCenter(cx, cz);
    });

    root.querySelector('#ov-wm-zin').addEventListener('click', function () {
      modalRenderer.setZoom(modalRenderer.getViewState().zoom * 1.3);
    });
    root.querySelector('#ov-wm-zout').addEventListener('click', function () {
      modalRenderer.setZoom(modalRenderer.getViewState().zoom / 1.3);
    });
    root.querySelector('#ov-wm-zfit').addEventListener('click', function () {
      modalRenderer.fitToTiles();
    });

    root.querySelector('#ov-wm-add-mk').addEventListener('click', function () {
      var open = mkFormEl.style.display === 'none';
      mkFormEl.style.display = open ? 'flex' : 'none';
      modalRenderer.setPlacingMarker(open);
      if (open) {
        var px = (modalGame && modalGame.player) ? Math.floor(modalGame.player.x || 0) : 0;
        var py = (modalGame && modalGame.player) ? Math.floor(modalGame.player.y || 64) : 64;
        var pz = (modalGame && modalGame.player) ? Math.floor(modalGame.player.z || 0) : 0;
        root.querySelector('#ov-wm-mk-x').value = String(px);
        root.querySelector('#ov-wm-mk-y').value = String(py);
        root.querySelector('#ov-wm-mk-z').value = String(pz);
      }
    });

    root.querySelector('#ov-wm-mk-cancel').addEventListener('click', function () {
      mkFormEl.style.display = 'none';
      modalRenderer.setPlacingMarker(false);
    });

    root.querySelector('#ov-wm-mk-save').addEventListener('click', function () {
      var label = String(root.querySelector('#ov-wm-mk-label').value || '').trim();
      var icon = String(root.querySelector('#ov-wm-mk-icon').value || 'pin');
      var color = String(root.querySelector('#ov-wm-mk-color').value || '#ffd54f');
      var x = parseInt(root.querySelector('#ov-wm-mk-x').value, 10) || 0;
      var y = parseInt(root.querySelector('#ov-wm-mk-y').value, 10) || 64;
      var z = parseInt(root.querySelector('#ov-wm-mk-z').value, 10) || 0;
      if (!label) {
        showToast('Enter a marker name');
        return;
      }
      upsertMarker({ label: label, icon: icon, color: color, x: x, y: y, z: z }).then(function (res) {
        if (res && res.ok) {
          root.querySelector('#ov-wm-mk-label').value = '';
          mkFormEl.style.display = 'none';
          modalRenderer.setPlacingMarker(false);
          modalRenderer.setMarkers(syncState.markers);
          renderSidebar();
          showToast('Saved marker "' + label + '"');
        } else {
          showToast((res && res.error) || 'Could not save marker');
        }
      });
    });

    if (visBtn) {
      visBtn.addEventListener('click', function () {
        syncState.isPublic = !syncState.isPublic;
        updateHeaderBadge();
        registerWorldOnServer(meta).then(function (res) {
          if (res && res.ok) {
            showToast(syncState.isPublic ? 'Map is now Public' : 'Map is now Private');
          } else {
            showToast((res && res.error) || 'Failed to update visibility');
          }
        });
      });
    }

    var syncBtn = root.querySelector('#ov-wm-sync');
    if (syncBtn) {
      syncBtn.addEventListener('click', function () {
        showToast('Syncing chunks...');
        syncNow(modalGame, { forcePin: true }).then(function (res) {
          if (res && res.ok) {
            showToast('Synced ' + (res.uploaded || 0) + ' chunks to Live Web Map');
          } else {
            showToast((res && res.error) || 'Sync unavailable offline');
          }
          updateHeaderBadge();
        });
      });
    }

    root.querySelector('#ov-wm-share').addEventListener('click', function () {
      var shareUrl = getShareUrl(meta.worldId);
      if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(shareUrl).then(function () {
          showToast('Copied Live Map URL: ' + shareUrl);
        }, function () {
          showToast('Live Map URL: ' + shareUrl);
        });
      } else {
        showToast('Live Map URL: ' + shareUrl);
      }
    });

    root.querySelector('#ov-wm-close').addEventListener('click', closeModal);

    var tabBtns = root.querySelectorAll('.ov-wm-tab');
    for (var ti = 0; ti < tabBtns.length; ti++) {
      (function (btn) {
        btn.addEventListener('click', function () {
          activeTab = btn.getAttribute('data-tab') || 'markers';
          for (var k = 0; k < tabBtns.length; k++) {
            tabBtns[k].classList.toggle('active', tabBtns[k] === btn);
          }
          renderSidebar();
        });
      })(tabBtns[ti]);
    }

    modalKeyHandler = function (e) {
      if (!modalEl) return;
      var tag = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : '';
      var isEditable = tag === 'input' || tag === 'textarea' || tag === 'select' || !!(e.target && e.target.isContentEditable);
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeModal();
      } else if ((e.key === 'm' || e.key === 'M') && !isEditable) {
        e.preventDefault();
        closeModal();
      }
    };
    window.addEventListener('keydown', modalKeyHandler);

    modalResizeHandler = function () {
      if (modalRenderer) modalRenderer.resize();
    };
    window.addEventListener('resize', modalResizeHandler);

    // Fetch remote tiles/markers/pins if signed in and sync current chunks
    if (isSignedIn) {
      syncNow(modalGame, { forcePin: true }).then(function () {
        return apiRequest('GET', '/api/worldmap?worldId=' + encodeURIComponent(meta.worldId));
      }).then(function (data) {
        if (!modalRenderer || !data || !data.ok) return;
        if (Array.isArray(data.tiles)) {
          for (var i = 0; i < data.tiles.length; i++) {
            var rt = data.tiles[i];
            var rk = (rt.tx | 0) + ',' + (rt.tz | 0);
            if (!syncState.localTiles.has(rk)) {
              modalRenderer.setTile(rt);
            }
          }
        }
        if (Array.isArray(data.markers)) {
          syncState.markers = data.markers;
          saveLocalMarkers(meta.worldId, syncState.markers);
          modalRenderer.setMarkers(syncState.markers);
        }
        if (Array.isArray(data.pins)) {
          syncState.pins = data.pins;
          modalRenderer.setPins(getAllPins());
        }
        if (data.world) {
          syncState.isPublic = Boolean(data.world.isPublic);
        }
        updateHeaderBadge();
        renderSidebar();
      }).catch(function () {});
    }

    // Live refresh local player pin inside open modal
    modalRefreshTimer = setInterval(function () {
      if (!modalRenderer || !modalGame) return;
      modalRenderer.setPins(getAllPins());
    }, 500);

    return true;
  }

  function closeModal() {
    if (modalRefreshTimer !== null) {
      clearInterval(modalRefreshTimer);
      modalRefreshTimer = null;
    }
    if (modalKeyHandler && typeof window !== 'undefined') {
      window.removeEventListener('keydown', modalKeyHandler);
      modalKeyHandler = null;
    }
    if (modalResizeHandler && typeof window !== 'undefined') {
      window.removeEventListener('resize', modalResizeHandler);
      modalResizeHandler = null;
    }
    if (modalRenderer) {
      modalRenderer.destroy();
      modalRenderer = null;
    }
    if (modalEl && modalEl.parentNode) {
      modalEl.parentNode.removeChild(modalEl);
    }
    modalEl = null;
    modalGame = null;
  }

  function upsertMarker(mk) {
    var worldId = syncState.worldId || 'local_world';
    var cleanLabel = String((mk && mk.label) || '').replace(/[\r\n\t\x00-\x1f]+/g, ' ').trim().slice(0, 48);
    if (!cleanLabel) return Promise.resolve({ ok: false, error: 'Label required' });
    var icon = VALID_ICONS.indexOf(String(mk.icon || 'pin')) !== -1 ? String(mk.icon) : 'pin';
    var color = HEX_COLOR_RE.test(String(mk.color || '')) ? String(mk.color) : '#ffd54f';
    var x = Math.trunc(Number(mk.x) || 0);
    var y = Math.trunc(Number(mk.y !== undefined ? mk.y : 64) || 64);
    var z = Math.trunc(Number(mk.z) || 0);

    var user = getSignedInUser();
    if (!user && !config.getAuthToken) {
      if (syncState.markers.length >= 50 && !mk.id) {
        return Promise.resolve({ ok: false, error: 'Marker limit reached (50 max)' });
      }
      var localMk = {
        id: mk.id || ('local_' + Date.now().toString(36) + '_' + Math.floor(Math.random() * 9999)),
        worldId: worldId,
        authorId: 'local',
        label: cleanLabel,
        icon: icon,
        x: x,
        y: y,
        z: z,
        color: color,
        createdAt: Date.now()
      };
      var idx = syncState.markers.findIndex(function (m) { return m.id === localMk.id; });
      if (idx >= 0) syncState.markers[idx] = localMk;
      else syncState.markers.push(localMk);
      saveLocalMarkers(worldId, syncState.markers);
      return Promise.resolve({ ok: true, offline: true, marker: localMk });
    }

    return apiRequest('POST', '/api/worldmap', {
      action: 'upsert_marker',
      worldId: worldId,
      id: mk.id || undefined,
      label: cleanLabel,
      icon: icon,
      x: x,
      y: y,
      z: z,
      color: color
    }).then(function (res) {
      if (res && res.ok && res.marker) {
        var idx2 = syncState.markers.findIndex(function (m) { return m.id === res.marker.id; });
        if (idx2 >= 0) syncState.markers[idx2] = res.marker;
        else syncState.markers.push(res.marker);
        saveLocalMarkers(worldId, syncState.markers);
      }
      return res;
    });
  }

  function deleteMarker(markerId) {
    var worldId = syncState.worldId || 'local_world';
    var user = getSignedInUser();
    syncState.markers = syncState.markers.filter(function (m) { return m.id !== markerId; });
    saveLocalMarkers(worldId, syncState.markers);
    if (!user && !config.getAuthToken) {
      return Promise.resolve({ ok: true, offline: true, deleted: true, id: markerId });
    }
    return apiRequest('POST', '/api/worldmap', {
      action: 'delete_marker',
      worldId: worldId,
      id: markerId
    });
  }

  function configure(opts) {
    if (!opts || typeof opts !== 'object') return;
    if (opts.apiBase !== undefined) config.apiBase = String(opts.apiBase || '');
    if (opts.fetchFn !== undefined) config.fetchFn = opts.fetchFn;
    if (opts.getAuthToken !== undefined) config.getAuthToken = opts.getAuthToken;
    if (opts.getUser !== undefined) config.getUser = opts.getUser;
  }

  function resetState() {
    closeModal();
    stopAutoSync();
    syncState.worldId = null;
    syncState.registeredWorldId = null;
    syncState.localTiles.clear();
    syncState.chunkSignatures.clear();
    syncState.dirtyKeys.clear();
    syncState.markers = [];
    syncState.pins = [];
    syncState.lastPinSentAt = 0;
    syncState.lastSyncAt = 0;
    syncState.syncing = false;
    syncState.boundGame = null;
  }

  MC.WorldMap = {
    configure: configure,
    resetState: resetState,
    escHtml: escHtml,
    bytesToBase64: bytesToBase64,
    base64ToBytes: base64ToBytes,
    getBiomeName: getBiomeName,
    getBlockMapColor: getBlockMapColor,
    encodeChunkTile: encodeChunkTile,
    decodeTile: decodeTile,
    createRenderer: createRenderer,
    scanWorld: scanWorld,
    markChunkDirty: markChunkDirty,
    syncNow: syncNow,
    startAutoSync: startAutoSync,
    stopAutoSync: stopAutoSync,
    upsertMarker: upsertMarker,
    deleteMarker: deleteMarker,
    getShareUrl: getShareUrl,
    openModal: openModal,
    closeModal: closeModal,
    isOpen: function () { return Boolean(modalEl); },
    getState: function () {
      return {
        worldId: syncState.worldId,
        isPublic: syncState.isPublic,
        localTileCount: syncState.localTiles.size,
        dirtyCount: syncState.dirtyKeys.size,
        markerCount: syncState.markers.length,
        pinCount: syncState.pins.length,
        lastSyncAt: syncState.lastSyncAt
      };
    }
  };
})(typeof window !== 'undefined' ? (window.MC = window.MC || {}) : (globalThis.MC = globalThis.MC || {}));
