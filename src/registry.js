(function (MC) {
  'use strict';

  var CONST = {
    CHUNK_X: 16,
    CHUNK_Y: 128,
    CHUNK_Z: 16,
    SEA_LEVEL: 44,
    DEFAULT_RENDER_DIST: 6,
    MAX_LIGHT: 15,
    TEX_COUNT: 256,
    SKIN_COUNT: 64,
    SKIN_SIZE: 64
  };

  var BLOCKS = {
    AIR: 0,
    GRASS: 1,
    DIRT: 2,
    STONE: 3,
    COBBLESTONE: 4,
    SAND: 5,
    SANDSTONE: 6,
    GRAVEL: 7,
    CLAY: 8,
    SNOW: 9,
    ICE: 10,
    BEDROCK: 11,
    WATER: 12,
    LAVA: 13,
    OAK_LOG: 14,
    OAK_PLANKS: 15,
    OAK_LEAVES: 16,
    BIRCH_LOG: 17,
    BIRCH_PLANKS: 18,
    BIRCH_LEAVES: 19,
    SPRUCE_LOG: 20,
    SPRUCE_PLANKS: 21,
    SPRUCE_LEAVES: 22,
    COAL_ORE: 23,
    IRON_ORE: 24,
    GOLD_ORE: 25,
    DIAMOND_ORE: 26,
    REDSTONE_ORE: 27,
    CRAFTING_TABLE: 28,
    FURNACE: 29,
    FURNACE_LIT: 30,
    CHEST: 31,
    TORCH: 32,
    GLASS: 33,
    BRICKS: 34,
    TNT: 35,
    CACTUS: 36,
    TALL_GRASS: 37,
    POPPY: 38,
    DANDELION: 39,
    SUGAR_CANE: 40,
    LADDER: 41,
    WOOL: 42,
    OBSIDIAN: 43,
    NETHERRACK: 44,
    GLOWSTONE: 45,
    PORTAL: 46,
    OAK_DOOR_CLOSED: 47,
    OAK_DOOR_OPEN: 48,
    OAK_FENCE: 49,
    OAK_SLAB: 50,
    COBBLE_SLAB: 51,
    BED: 52,
    MOSSY_COBBLE: 53,
    FIRE: 54,
    OAK_STAIRS: 55,
    COBBLE_STAIRS: 56,
    BOOKSHELF: 57,
    LAPIS_ORE: 58,
    EMERALD_ORE: 59,
    END_STONE: 60,
    END_PORTAL_FRAME: 61,
    END_PORTAL: 62,
    ENCHANTING_TABLE: 63,
    FARMLAND: 64,
    WHEAT: 65,
    REDSTONE_WIRE: 66,
    REDSTONE_TORCH: 67,
    LEVER: 68,
    STONE_BUTTON: 69,
    PRESSURE_PLATE: 70,
    REDSTONE_LAMP: 71,
    REDSTONE_LAMP_LIT: 72,
    DRAGON_EGG: 73,
    // Wave 2 Core Blocks (74..99)
    ANVIL: 74,
    BREWING_STAND: 75,
    NETHER_BRICK: 76,
    NETHER_WART: 77,
    SOUL_SAND: 78,
    STONE_BRICKS: 79,
    IRON_BARS: 80,
    WITHER_SKULL_BLOCK: 81,
    RAIL: 82,
    POWERED_RAIL: 83,
    PISTON: 84,
    STICKY_PISTON: 85,
    PISTON_HEAD: 86,
    REPEATER: 87,
    ENDER_CHEST: 88,
    JUKEBOX: 89,
    NOTE_BLOCK: 90,
    LANTERN: 91,
    CAMPFIRE: 92,
    OAK_TRAPDOOR: 93,
    OAK_SIGN: 94,
    GLASS_PANE: 95,
    CARPET: 96,
    LILY_PAD: 97,
    BAMBOO: 98,
    SOUL_FIRE: 99,
    // Wave 2 Biome, Decorative, Storage & Colored Blocks (190..237)
    JUNGLE_LOG: 190,
    JUNGLE_PLANKS: 191,
    JUNGLE_LEAVES: 192,
    MELON: 193,
    ACACIA_LOG: 194,
    ACACIA_PLANKS: 195,
    ACACIA_LEAVES: 196,
    TERRACOTTA: 197,
    RED_SAND: 198,
    CHERRY_LOG: 199,
    CHERRY_PLANKS: 200,
    CHERRY_LEAVES: 201,
    CRIMSON_NYLIUM: 202,
    CRIMSON_STEM: 203,
    CRIMSON_PLANKS: 204,
    CRIMSON_WART_BLOCK: 205,
    SHROOMLIGHT: 206,
    WARPED_NYLIUM: 207,
    WARPED_STEM: 208,
    WARPED_PLANKS: 209,
    WARPED_WART_BLOCK: 210,
    BASALT: 211,
    WOOL_RED: 212,
    WOOL_BLUE: 213,
    WOOL_GREEN: 214,
    WOOL_YELLOW: 215,
    WOOL_BLACK: 216,
    WOOL_PURPLE: 217,
    WOOL_CYAN: 218,
    CONCRETE_WHITE: 219,
    CONCRETE_RED: 220,
    CONCRETE_BLUE: 221,
    CONCRETE_GREEN: 222,
    CONCRETE_YELLOW: 223,
    CONCRETE_BLACK: 224,
    CONCRETE_PURPLE: 225,
    CONCRETE_CYAN: 226,
    GOLD_BLOCK: 227,
    IRON_BLOCK: 228,
    DIAMOND_BLOCK: 229,
    NETHER_BRICK_FENCE: 230,
    CARPET_RED: 231,
    CARPET_BLUE: 232,
    CARPET_GREEN: 233,
    CARPET_YELLOW: 234,
    CARPET_BLACK: 235,
    CARPET_PURPLE: 236,
    CARPET_CYAN: 237,
    // v4 Villages & Economy Blocks
    EMERALD_BLOCK: 238,
    BELL: 239,
    HAY_BALE: 240,
    PATH_BLOCK: 241,
    // v4 Deep Caves, Lush Caves, Amethyst Geodes & Deep Dark Blocks
    DEEPSLATE: 242,
    DEEPSLATE_DIAMOND_ORE: 243,
    DEEPSLATE_EMERALD_ORE: 244,
    MOSS_BLOCK: 245,
    GLOW_BERRIES_VINE: 246,
    DRIPLEAF: 247,
    SPORE_BLOSSOM: 248,
    SMOOTH_BASALT: 249,
    CALCITE: 250,
    AMETHYST_BLOCK: 251,
    AMETHYST_CLUSTER: 252,
    SCULK: 253,
    SCULK_VEIN: 254,
    SCULK_SENSOR: 107,
    SCULK_SHRIEKER: 108,
    REINFORCED_DEEPSLATE: 109,
    SCULK_CATALYST: 189,
    // v4 Automation Redstone Blocks
    HOPPER: 126,
    OBSERVER: 127,
    DISPENSER: 128,
    DROPPER: 129,
    COMPARATOR: 164
  };

  var ITEMS = {
    // Existing v1/v2 IDs 100..155 preserved unchanged for full save compatibility
    STICK: 100,
    COAL: 101,
    IRON_INGOT: 102,
    GOLD_INGOT: 103,
    DIAMOND: 104,
    REDSTONE: 105,
    BRICK_ITEM: 106,
    WOOD_PICKAXE: 110,
    STONE_PICKAXE: 111,
    IRON_PICKAXE: 112,
    DIAMOND_PICKAXE: 113,
    WOOD_AXE: 114,
    STONE_AXE: 115,
    IRON_AXE: 116,
    DIAMOND_AXE: 117,
    WOOD_SHOVEL: 118,
    STONE_SHOVEL: 119,
    IRON_SHOVEL: 120,
    DIAMOND_SHOVEL: 121,
    WOOD_SWORD: 122,
    STONE_SWORD: 123,
    IRON_SWORD: 124,
    DIAMOND_SWORD: 125,
    RAW_PORK: 130,
    COOKED_PORK: 131,
    RAW_BEEF: 132,
    COOKED_BEEF: 133,
    APPLE: 134,
    BREAD: 135,
    BOW: 136,
    ARROW: 137,
    FLINT_AND_STEEL: 138,
    BUCKET: 139,
    WATER_BUCKET: 140,
    LAVA_BUCKET: 141,
    LEATHER_HELMET: 142,
    LEATHER_CHESTPLATE: 143,
    LEATHER_LEGGINGS: 144,
    LEATHER_BOOTS: 145,
    IRON_HELMET: 146,
    IRON_CHESTPLATE: 147,
    IRON_LEGGINGS: 148,
    IRON_BOOTS: 149,
    DIAMOND_HELMET: 150,
    DIAMOND_CHESTPLATE: 151,
    DIAMOND_LEGGINGS: 152,
    DIAMOND_BOOTS: 153,
    LEATHER: 154,
    BONE: 155,
    // v3 items 156..188 (164/179 omitted because BONE=155 & BREAD=135 exist above)
    RAW_CHICKEN: 156,
    COOKED_CHICKEN: 157,
    FEATHER: 158,
    RAW_MUTTON: 159,
    COOKED_MUTTON: 160,
    RAW_RABBIT: 161,
    COOKED_RABBIT: 162,
    ROTTEN_FLESH: 163,
    STRING: 165,
    GUNPOWDER: 166,
    ENDER_PEARL: 167,
    SLIMEBALL: 168,
    BLAZE_ROD: 169,
    BLAZE_POWDER: 170,
    EYE_OF_ENDER: 171,
    GHAST_TEAR: 172,
    MAGMA_CREAM: 173,
    INK_SAC: 174,
    LAPIS_LAZULI: 175,
    EMERALD: 176,
    WHEAT_SEEDS: 177,
    WHEAT_ITEM: 178,
    CARROT: 180,
    GOLDEN_APPLE: 181,
    GOLD_SWORD: 182,
    WOOD_HOE: 183,
    STONE_HOE: 184,
    IRON_HOE: 185,
    DIAMOND_HOE: 186,
    SHIELD: 187,
    OAK_BOAT: 188,
    // Wave 2 Non-Block Items (300..347)
    NETHER_WART_ITEM: 300,
    WITHER_SKELETON_SKULL: 301,
    MELON_SLICE: 302,
    GLISTERING_MELON: 303,
    SUGAR: 304,
    GOLDEN_CARROT: 305,
    SPIDER_EYE: 306,
    FERMENTED_SPIDER_EYE: 307,
    GLASS_BOTTLE: 308,
    WATER_BOTTLE: 309,
    POTION_AWKWARD: 310,
    POTION_SWIFTNESS: 311,
    POTION_HEALING: 312,
    POTION_STRENGTH: 313,
    POTION_FIRE_RES: 314,
    POTION_NIGHT_VISION: 315,
    POTION_INVISIBILITY: 316,
    POTION_HARMING: 317,
    POTION_REGEN: 318,
    MILK_BUCKET: 319,
    NETHER_STAR: 320,
    MINECART: 321,
    ELYTRA: 322,
    FIREWORK_ROCKET: 323,
    PAPER: 324,
    BOOK: 325,
    ENCHANTED_BOOK: 326,
    FISHING_ROD: 327,
    RAW_COD: 328,
    COOKED_COD: 329,
    RAW_SALMON: 330,
    COOKED_SALMON: 331,
    SADDLE: 332,
    NAME_TAG: 333,
    DYE_RED: 334,
    DYE_YELLOW: 335,
    DYE_BLUE: 336,
    DYE_GREEN: 337,
    DYE_BLACK: 338,
    DYE_WHITE: 339,
    DYE_PURPLE: 340,
    DYE_CYAN: 341,
    DISC_CAT: 342,
    DISC_BLOCKS: 343,
    DISC_CHIRP: 344,
    DISC_MALL: 345,
    DISC_PIGSTEP: 346,
    DISC_MELLOHI: 347,
    // v4 Deep Caves, Geodes, Deep Dark & Redstone Materials (348..351)
    GLOW_BERRIES: 348,
    AMETHYST_SHARD: 349,
    ECHO_SHARD: 350,
    NETHER_QUARTZ: 351
  };

  var TEX = {
    GRASS_TOP: 0,
    GRASS_SIDE: 1,
    DIRT: 2,
    STONE: 3,
    COBBLESTONE: 4,
    SAND: 5,
    SANDSTONE_TOP: 6,
    SANDSTONE_SIDE: 7,
    GRAVEL: 8,
    CLAY: 9,
    SNOW: 10,
    ICE: 11,
    BEDROCK: 12,
    WATER: 13,
    LAVA: 14,
    OAK_LOG_SIDE: 15,
    OAK_LOG_TOP: 16,
    OAK_PLANKS: 17,
    OAK_LEAVES: 18,
    BIRCH_LOG_SIDE: 19,
    BIRCH_LOG_TOP: 20,
    BIRCH_PLANKS: 21,
    BIRCH_LEAVES: 22,
    SPRUCE_LOG_SIDE: 23,
    SPRUCE_LOG_TOP: 24,
    SPRUCE_PLANKS: 25,
    SPRUCE_LEAVES: 26,
    COAL_ORE: 27,
    IRON_ORE: 28,
    GOLD_ORE: 29,
    DIAMOND_ORE: 30,
    REDSTONE_ORE: 31,
    CRAFTING_TOP: 32,
    CRAFTING_SIDE: 33,
    FURNACE_FRONT: 34,
    FURNACE_LIT_FRONT: 35,
    FURNACE_SIDE: 36,
    FURNACE_TOP: 37,
    CHEST_FRONT: 38,
    CHEST_SIDE: 39,
    CHEST_TOP: 40,
    TORCH: 41,
    GLASS: 42,
    BRICKS: 43,
    TNT_TOP: 44,
    TNT_SIDE: 45,
    TNT_BOTTOM: 46,
    CACTUS_TOP: 47,
    CACTUS_SIDE: 48,
    TALL_GRASS: 49,
    POPPY: 50,
    DANDELION: 51,
    SUGAR_CANE: 52,
    LADDER: 53,
    WOOL: 54,
    CRACK_0: 55,
    CRACK_1: 56,
    CRACK_2: 57,
    CRACK_3: 58,
    CRACK_4: 59,
    CRACK_5: 60,
    CRACK_6: 61,
    CRACK_7: 62,
    WHITE: 63,
    OBSIDIAN: 64,
    NETHERRACK: 65,
    GLOWSTONE: 66,
    PORTAL: 67,
    OAK_DOOR: 68,
    BED_TOP: 69,
    BED_SIDE: 70,
    MOSSY_COBBLE: 71,
    FIRE: 72,
    OAK_FENCE: 73,
    BOOKSHELF_SIDE: 74,
    LAPIS_ORE: 75,
    EMERALD_ORE: 76,
    END_STONE: 77,
    END_PORTAL_FRAME_TOP: 78,
    END_PORTAL_FRAME_SIDE: 79,
    END_PORTAL_EYE: 80,
    END_PORTAL_STARFIELD: 81,
    ENCHANTING_TOP: 82,
    ENCHANTING_SIDE: 83,
    ENCHANTING_BOTTOM: 84,
    FARMLAND_DRY: 85,
    FARMLAND_WET: 86,
    WHEAT_0: 87,
    WHEAT_1: 88,
    WHEAT_2: 89,
    WHEAT_3: 90,
    REDSTONE_WIRE_DOT: 91,
    REDSTONE_WIRE_LINE: 92,
    REDSTONE_TORCH_ON: 93,
    REDSTONE_TORCH_OFF: 94,
    LEVER_BASE: 95,
    REDSTONE_LAMP_OFF: 96,
    REDSTONE_LAMP_ON: 97,
    DRAGON_EGG: 98,
    GRASS_TOP_GRAY: 99,
    GRASS_SIDE_OVERLAY: 100,
    LEAVES_OAK_GRAY: 101,
    CHEST_LATCH: 102,
    // Wave 2 Block Textures (103..203)
    ANVIL_TOP: 103,
    ANVIL_SIDE: 104,
    BREWING_BASE: 105,
    BREWING_STAND: 106,
    NETHER_BRICK: 107,
    NETHER_WART_0: 108,
    NETHER_WART_1: 109,
    NETHER_WART_2: 110,
    NETHER_WART_3: 111,
    SOUL_SAND: 112,
    STONE_BRICKS: 113,
    STONE_BRICKS_MOSSY: 114,
    STONE_BRICKS_CRACKED: 115,
    STONE_BRICKS_CHISELED: 116,
    IRON_BARS: 117,
    WITHER_SKULL_FRONT: 118,
    WITHER_SKULL_SIDE: 119,
    RAIL_STRAIGHT: 120,
    RAIL_CURVED: 121,
    POWERED_RAIL_OFF: 122,
    POWERED_RAIL_ON: 123,
    PISTON_TOP: 124,
    PISTON_TOP_STICKY: 125,
    PISTON_SIDE: 126,
    PISTON_BOTTOM: 127,
    PISTON_INNER: 128,
    REPEATER_OFF: 129,
    REPEATER_ON: 130,
    ENDER_CHEST_FRONT: 131,
    ENDER_CHEST_SIDE: 132,
    ENDER_CHEST_TOP: 133,
    JUKEBOX_TOP: 134,
    JUKEBOX_SIDE: 135,
    NOTE_BLOCK: 136,
    LANTERN_SIDE: 137,
    LANTERN_TOP: 138,
    CAMPFIRE_LOG: 139,
    CAMPFIRE_FIRE: 140,
    CAMPFIRE_ASH: 141,
    OAK_TRAPDOOR: 142,
    OAK_SIGN: 143,
    LILY_PAD: 144,
    BAMBOO_STALK: 145,
    BAMBOO_LEAVES: 146,
    SOUL_FIRE: 147,
    JUNGLE_LOG_SIDE: 148,
    JUNGLE_LOG_TOP: 149,
    JUNGLE_PLANKS: 150,
    JUNGLE_LEAVES_GRAY: 151,
    MELON_SIDE: 152,
    MELON_TOP: 153,
    ACACIA_LOG_SIDE: 154,
    ACACIA_LOG_TOP: 155,
    ACACIA_PLANKS: 156,
    ACACIA_LEAVES_GRAY: 157,
    TERRACOTTA_0: 158,
    TERRACOTTA_1: 159,
    TERRACOTTA_2: 160,
    TERRACOTTA_3: 161,
    TERRACOTTA_4: 162,
    TERRACOTTA_5: 163,
    TERRACOTTA_6: 164,
    TERRACOTTA_7: 165,
    RED_SAND: 166,
    CHERRY_LOG_SIDE: 167,
    CHERRY_LOG_TOP: 168,
    CHERRY_PLANKS: 169,
    CHERRY_LEAVES: 170,
    CRIMSON_NYLIUM_TOP: 171,
    CRIMSON_NYLIUM_SIDE: 172,
    CRIMSON_STEM_SIDE: 173,
    CRIMSON_STEM_TOP: 174,
    CRIMSON_PLANKS: 175,
    CRIMSON_WART_BLOCK: 176,
    SHROOMLIGHT: 177,
    WARPED_NYLIUM_TOP: 178,
    WARPED_NYLIUM_SIDE: 179,
    WARPED_STEM_SIDE: 180,
    WARPED_STEM_TOP: 181,
    WARPED_PLANKS: 182,
    WARPED_WART_BLOCK: 183,
    BASALT_SIDE: 184,
    BASALT_TOP: 185,
    WOOL_RED: 186,
    WOOL_BLUE: 187,
    WOOL_GREEN: 188,
    WOOL_YELLOW: 189,
    WOOL_BLACK: 190,
    WOOL_PURPLE: 191,
    WOOL_CYAN: 192,
    CONCRETE_WHITE: 193,
    CONCRETE_RED: 194,
    CONCRETE_BLUE: 195,
    CONCRETE_GREEN: 196,
    CONCRETE_YELLOW: 197,
    CONCRETE_BLACK: 198,
    CONCRETE_PURPLE: 199,
    CONCRETE_CYAN: 200,
    GOLD_BLOCK: 201,
    IRON_BLOCK: 202,
    DIAMOND_BLOCK: 203,
    // v4 Block Textures (204..241 — strictly <= 254 for 8-bit mesher greedy mask)
    EMERALD_BLOCK: 204,
    BELL: 205,
    HAY_BALE_TOP: 206,
    HAY_BALE_SIDE: 207,
    PATH_TOP: 208,
    PATH_SIDE: 209,
    DEEPSLATE_TOP: 210,
    DEEPSLATE_SIDE: 211,
    DEEPSLATE_DIAMOND_ORE: 212,
    DEEPSLATE_EMERALD_ORE: 213,
    MOSS_BLOCK: 214,
    GLOW_BERRIES_VINE: 215,
    DRIPLEAF: 216,
    SPORE_BLOSSOM: 217,
    SMOOTH_BASALT: 218,
    CALCITE: 219,
    AMETHYST_BLOCK: 220,
    AMETHYST_CLUSTER: 221,
    SCULK: 222,
    SCULK_VEIN: 223,
    SCULK_SENSOR_TOP: 224,
    SCULK_SENSOR_SIDE: 225,
    SCULK_SHRIEKER_TOP: 226,
    SCULK_SHRIEKER_SIDE: 227,
    REINFORCED_DEEPSLATE_TOP: 228,
    REINFORCED_DEEPSLATE_SIDE: 229,
    SCULK_CATALYST_TOP: 230,
    SCULK_CATALYST_SIDE: 231,
    HOPPER_TOP: 232,
    HOPPER_SIDE: 233,
    OBSERVER_FRONT: 234,
    OBSERVER_BACK: 235,
    OBSERVER_SIDE: 236,
    OBSERVER_TOP: 237,
    DISPENSER_FRONT: 238,
    DROPPER_FRONT: 239,
    COMPARATOR_TOP: 240,
    COMPARATOR_SIDE: 241
  };

  var SKINS = {
    STEVE: 0,
    ALEX: 1,
    KNIGHT: 2,
    EXPLORER: 3,
    ARMOR_LEATHER: 4,
    ARMOR_IRON: 5,
    ARMOR_DIAMOND: 6,
    PIG: 7,
    COW: 8,
    SHEEP: 9,
    SHEEP_WOOL: 10,
    CHICKEN: 11,
    WOLF: 12,
    WOLF_TAME: 13,
    HORSE: 14,
    RABBIT: 15,
    SQUID: 16,
    VILLAGER: 17,
    IRON_GOLEM: 18,
    ZOMBIE: 19,
    SKELETON: 20,
    SPIDER: 21,
    CREEPER: 22,
    ENDERMAN: 23,
    SLIME: 24,
    WITCH: 25,
    GHAST: 26,
    GHAST_SHOOTING: 27,
    ZOMBIFIED_PIGLIN: 28,
    BLAZE: 29,
    MAGMA_CUBE: 30,
    ENDER_DRAGON: 31,
    OAK_BOAT: 32,
    END_CRYSTAL: 33,
    SHIELD: 34,
    ENCHANT_BOOK: 35,
    // Wave 2 Skin Atlas Extensions (36..43)
    WITHER_SKELETON: 36,
    WITHER: 37,
    WITHER_ARMOR: 38,
    WITHER_SKULL: 39,
    MINECART: 40,
    ELYTRA: 41,
    BOBBER: 42,
    EYE_OF_ENDER_ENTITY: 43,
    // v4 Villager Professions & Warden Boss Skins (44..49)
    VILLAGER_FARMER: 44,
    VILLAGER_LIBRARIAN: 45,
    VILLAGER_BLACKSMITH: 46,
    VILLAGER_CLERIC: 47,
    VILLAGER_FLETCHER: 48,
    WARDEN: 49
  };

  var PLAYER_SKINS = ['steve', 'alex', 'knight', 'explorer'];

  var BIOMES = {
    OCEAN: 0,
    BEACH: 1,
    PLAINS: 2,
    FOREST: 3,
    BIRCH_FOREST: 4,
    TAIGA: 5,
    DESERT: 6,
    MOUNTAINS: 7,
    RIVER: 8,
    NETHER: 9,
    THE_END: 10,
    // Wave 2 Biomes (11..18)
    JUNGLE: 11,
    SWAMP: 12,
    SAVANNA: 13,
    BADLANDS: 14,
    CHERRY_GROVE: 15,
    CRIMSON_FOREST: 16,
    WARPED_FOREST: 17,
    SOUL_SAND_VALLEY: 18
  };

  var BIOME_NAMES = [
    'Ocean',
    'Beach',
    'Plains',
    'Forest',
    'Birch Forest',
    'Taiga',
    'Desert',
    'Mountains',
    'River',
    'The Nether',
    'The End',
    'Jungle',
    'Swamp',
    'Savanna',
    'Badlands',
    'Cherry Grove',
    'Crimson Forest',
    'Warped Forest',
    'Soul Sand Valley'
  ];

  var BIOME_DATA = [
    { id: BIOMES.OCEAN,            name: 'Ocean',            grassTint: [0.56, 0.76, 0.40], foliageTint: [0.45, 0.69, 0.30] },
    { id: BIOMES.BEACH,            name: 'Beach',            grassTint: [0.56, 0.76, 0.40], foliageTint: [0.45, 0.69, 0.30] },
    { id: BIOMES.PLAINS,           name: 'Plains',           grassTint: [0.57, 0.78, 0.35], foliageTint: [0.47, 0.72, 0.25] },
    { id: BIOMES.FOREST,           name: 'Forest',           grassTint: [0.47, 0.75, 0.35], foliageTint: [0.35, 0.68, 0.24] },
    { id: BIOMES.BIRCH_FOREST,     name: 'Birch Forest',     grassTint: [0.53, 0.76, 0.40], foliageTint: [0.50, 0.72, 0.34] },
    { id: BIOMES.TAIGA,            name: 'Taiga',            grassTint: [0.52, 0.69, 0.52], foliageTint: [0.38, 0.56, 0.42] },
    { id: BIOMES.DESERT,           name: 'Desert',           grassTint: [0.75, 0.72, 0.42], foliageTint: [0.68, 0.65, 0.34] },
    { id: BIOMES.MOUNTAINS,        name: 'Mountains',        grassTint: [0.54, 0.71, 0.48], foliageTint: [0.43, 0.64, 0.36] },
    { id: BIOMES.RIVER,            name: 'River',            grassTint: [0.56, 0.76, 0.40], foliageTint: [0.45, 0.69, 0.30] },
    { id: BIOMES.NETHER,           name: 'The Nether',       grassTint: [0.58, 0.68, 0.45], foliageTint: [0.48, 0.60, 0.38] },
    { id: BIOMES.THE_END,          name: 'The End',          grassTint: [0.58, 0.68, 0.45], foliageTint: [0.48, 0.60, 0.38] },
    { id: BIOMES.JUNGLE,           name: 'Jungle',           dimension: 'overworld', grassTint: [0.35, 0.80, 0.24], foliageTint: [0.19, 0.73, 0.09] },
    { id: BIOMES.SWAMP,            name: 'Swamp',            dimension: 'overworld', grassTint: [0.42, 0.44, 0.22], foliageTint: [0.42, 0.44, 0.22], waterTint: [0.38, 0.48, 0.34] },
    { id: BIOMES.SAVANNA,          name: 'Savanna',          dimension: 'overworld', grassTint: [0.75, 0.70, 0.33], foliageTint: [0.68, 0.62, 0.24] },
    { id: BIOMES.BADLANDS,         name: 'Badlands',         dimension: 'overworld', grassTint: [0.56, 0.51, 0.30], foliageTint: [0.62, 0.51, 0.28] },
    { id: BIOMES.CHERRY_GROVE,     name: 'Cherry Grove',     dimension: 'overworld', grassTint: [0.71, 0.86, 0.42], foliageTint: [0.97, 0.72, 0.82] },
    { id: BIOMES.CRIMSON_FOREST,   name: 'Crimson Forest',   dimension: 'nether',    grassTint: [0.58, 0.20, 0.22], foliageTint: [0.64, 0.16, 0.18] },
    { id: BIOMES.WARPED_FOREST,    name: 'Warped Forest',    dimension: 'nether',    grassTint: [0.16, 0.56, 0.52], foliageTint: [0.12, 0.62, 0.56] },
    { id: BIOMES.SOUL_SAND_VALLEY, name: 'Soul Sand Valley', dimension: 'nether',    grassTint: [0.38, 0.34, 0.32], foliageTint: [0.38, 0.34, 0.32] }
  ];

  var ENCHANTS = {
    sharpness:  { id: 'sharpness',  name: 'Sharpness',  maxLevel: 5, targets: ['sword'],                                                                         minXp: 1 },
    knockback:  { id: 'knockback',  name: 'Knockback',  maxLevel: 2, targets: ['sword'],                                                                         minXp: 2 },
    efficiency: { id: 'efficiency', name: 'Efficiency', maxLevel: 5, targets: ['pickaxe', 'axe', 'shovel', 'hoe'],                                               minXp: 1 },
    unbreaking: { id: 'unbreaking', name: 'Unbreaking', maxLevel: 3, targets: ['pickaxe', 'axe', 'shovel', 'hoe', 'sword', 'bow', 'armor', 'shield', 'fishing_rod'], minXp: 2 },
    protection: { id: 'protection', name: 'Protection', maxLevel: 4, targets: ['armor'],                                                                         minXp: 1 },
    power:      { id: 'power',      name: 'Power',      maxLevel: 5, targets: ['bow'],                                                                           minXp: 1 }
  };

  var ROMAN_LEVELS = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];

  var B = BLOCKS;
  var I = ITEMS;
  var T = TEX;

  function allFaces(t) {
    return [t, t, t, t, t, t];
  }

  function pillarFaces(top, side, bottom) {
    var bot = bottom !== undefined ? bottom : top;
    return [top, bot, side, side, side, side];
  }

  function frontFaces(top, side, front, bottom) {
    var bot = bottom !== undefined ? bottom : top;
    return [top, bot, side, side, front, side];
  }

  var BLOCK_DEFS = new Array(256);

  function defBlock(id, name, opts) {
    var opaque = opts.opaque !== undefined ? opts.opaque : true;
    var solid = opts.solid !== undefined ? opts.solid : true;
    var drop = opts.drop !== undefined ? opts.drop : (opts.drops !== undefined ? opts.drops : id);
    var dropCount = opts.dropCount !== undefined ? opts.dropCount : (drop > 0 ? 1 : 0);
    var hardness = opts.hardness !== undefined ? opts.hardness : 1.0;
    var blastResist = opts.blastResist !== undefined
      ? opts.blastResist
      : (hardness < 0 ? 3600000 : hardness * 3);
    BLOCK_DEFS[id] = {
      id: id,
      name: name,
      solid: solid,
      opaque: opaque,
      transparent: !opaque,
      translucent: !!opts.translucent,
      cutout: !!opts.cutout,
      cross: !!opts.cross,
      fluid: !!opts.fluid,
      climbable: !!opts.climbable,
      isPortal: !!opts.isPortal,
      isEndPortal: !!opts.isEndPortal,
      isDoor: !!opts.isDoor,
      doorOpen: !!opts.doorOpen,
      isFence: !!opts.isFence,
      isSlab: !!opts.isSlab,
      isStairs: !!opts.isStairs,
      isBed: !!opts.isBed,
      isFire: !!opts.isFire,
      directional: !!opts.directional,
      gravity: !!opts.gravity,
      slowWalk: opts.slowWalk !== undefined ? opts.slowWalk : undefined,
      customModel: opts.customModel || null,
      light: opts.light || 0,
      hardness: hardness,
      blastResist: blastResist,
      tool: opts.tool || null,
      minTier: opts.minTier || 0,
      drop: drop,
      drops: drop,
      dropCount: dropCount,
      dropMin: opts.dropMin !== undefined ? opts.dropMin : dropCount,
      dropMax: opts.dropMax !== undefined ? opts.dropMax : dropCount,
      material: opts.material || 'stone',
      faces: opts.faces || allFaces(0)
    };
  }

  defBlock(B.AIR, 'Air', {
    solid: false, opaque: false, hardness: 0, drop: 0, dropCount: 0, material: 'air',
    faces: allFaces(0)
  });
  defBlock(B.GRASS, 'Grass Block', {
    hardness: 0.6, tool: 'shovel', drop: B.DIRT, material: 'grass',
    faces: pillarFaces(T.GRASS_TOP, T.GRASS_SIDE, T.DIRT)
  });
  defBlock(B.DIRT, 'Dirt', {
    hardness: 0.5, tool: 'shovel', material: 'dirt',
    faces: allFaces(T.DIRT)
  });
  defBlock(B.STONE, 'Stone', {
    hardness: 1.5, tool: 'pickaxe', minTier: 1, drop: B.COBBLESTONE, material: 'stone',
    faces: allFaces(T.STONE)
  });
  defBlock(B.COBBLESTONE, 'Cobblestone', {
    hardness: 2.0, tool: 'pickaxe', minTier: 1, material: 'stone',
    faces: allFaces(T.COBBLESTONE)
  });
  defBlock(B.SAND, 'Sand', {
    gravity: true, hardness: 0.5, tool: 'shovel', material: 'sand',
    faces: allFaces(T.SAND)
  });
  defBlock(B.SANDSTONE, 'Sandstone', {
    hardness: 0.8, tool: 'pickaxe', minTier: 1, material: 'stone',
    faces: pillarFaces(T.SANDSTONE_TOP, T.SANDSTONE_SIDE)
  });
  defBlock(B.GRAVEL, 'Gravel', {
    gravity: true, hardness: 0.6, tool: 'shovel', material: 'gravel',
    faces: allFaces(T.GRAVEL)
  });
  defBlock(B.CLAY, 'Clay', {
    hardness: 0.6, tool: 'shovel', material: 'dirt',
    faces: allFaces(T.CLAY)
  });
  defBlock(B.SNOW, 'Snow Block', {
    hardness: 0.2, tool: 'shovel', material: 'snow',
    faces: allFaces(T.SNOW)
  });
  defBlock(B.ICE, 'Ice', {
    opaque: false, translucent: true, hardness: 0.5, tool: 'pickaxe', drop: 0, dropCount: 0, material: 'glass',
    faces: allFaces(T.ICE)
  });
  defBlock(B.BEDROCK, 'Bedrock', {
    hardness: -1, drop: 0, dropCount: 0, material: 'stone',
    faces: allFaces(T.BEDROCK)
  });
  defBlock(B.WATER, 'Water', {
    solid: false, opaque: false, translucent: true, fluid: true, hardness: -1, drop: 0, dropCount: 0, material: 'water',
    faces: allFaces(T.WATER)
  });
  defBlock(B.LAVA, 'Lava', {
    solid: false, opaque: false, translucent: true, fluid: true, light: 15, hardness: -1, drop: 0, dropCount: 0, material: 'lava',
    faces: allFaces(T.LAVA)
  });
  defBlock(B.OAK_LOG, 'Oak Log', {
    hardness: 2.0, tool: 'axe', material: 'wood',
    faces: pillarFaces(T.OAK_LOG_TOP, T.OAK_LOG_SIDE)
  });
  defBlock(B.OAK_PLANKS, 'Oak Planks', {
    hardness: 2.0, tool: 'axe', material: 'wood',
    faces: allFaces(T.OAK_PLANKS)
  });
  defBlock(B.OAK_LEAVES, 'Oak Leaves', {
    opaque: false, cutout: true, hardness: 0.2, drop: 0, dropCount: 0, material: 'leaves',
    faces: allFaces(T.OAK_LEAVES)
  });
  defBlock(B.BIRCH_LOG, 'Birch Log', {
    hardness: 2.0, tool: 'axe', material: 'wood',
    faces: pillarFaces(T.BIRCH_LOG_TOP, T.BIRCH_LOG_SIDE)
  });
  defBlock(B.BIRCH_PLANKS, 'Birch Planks', {
    hardness: 2.0, tool: 'axe', material: 'wood',
    faces: allFaces(T.BIRCH_PLANKS)
  });
  defBlock(B.BIRCH_LEAVES, 'Birch Leaves', {
    opaque: false, cutout: true, hardness: 0.2, drop: 0, dropCount: 0, material: 'leaves',
    faces: allFaces(T.BIRCH_LEAVES)
  });
  defBlock(B.SPRUCE_LOG, 'Spruce Log', {
    hardness: 2.0, tool: 'axe', material: 'wood',
    faces: pillarFaces(T.SPRUCE_LOG_TOP, T.SPRUCE_LOG_SIDE)
  });
  defBlock(B.SPRUCE_PLANKS, 'Spruce Planks', {
    hardness: 2.0, tool: 'axe', material: 'wood',
    faces: allFaces(T.SPRUCE_PLANKS)
  });
  defBlock(B.SPRUCE_LEAVES, 'Spruce Leaves', {
    opaque: false, cutout: true, hardness: 0.2, drop: 0, dropCount: 0, material: 'leaves',
    faces: allFaces(T.SPRUCE_LEAVES)
  });
  defBlock(B.COAL_ORE, 'Coal Ore', {
    hardness: 3.0, tool: 'pickaxe', minTier: 1, drop: I.COAL, dropCount: 1, material: 'stone',
    faces: allFaces(T.COAL_ORE)
  });
  defBlock(B.IRON_ORE, 'Iron Ore', {
    hardness: 3.0, tool: 'pickaxe', minTier: 2, drop: B.IRON_ORE, dropCount: 1, material: 'stone',
    faces: allFaces(T.IRON_ORE)
  });
  defBlock(B.GOLD_ORE, 'Gold Ore', {
    hardness: 3.0, tool: 'pickaxe', minTier: 3, drop: B.GOLD_ORE, dropCount: 1, material: 'stone',
    faces: allFaces(T.GOLD_ORE)
  });
  defBlock(B.DIAMOND_ORE, 'Diamond Ore', {
    hardness: 3.0, tool: 'pickaxe', minTier: 3, drop: I.DIAMOND, dropCount: 1, material: 'stone',
    faces: allFaces(T.DIAMOND_ORE)
  });
  defBlock(B.REDSTONE_ORE, 'Redstone Ore', {
    light: 4, hardness: 3.0, tool: 'pickaxe', minTier: 3, drop: I.REDSTONE, dropCount: 4, material: 'stone',
    faces: allFaces(T.REDSTONE_ORE)
  });
  defBlock(B.CRAFTING_TABLE, 'Crafting Table', {
    hardness: 2.5, tool: 'axe', material: 'wood',
    faces: pillarFaces(T.CRAFTING_TOP, T.CRAFTING_SIDE, T.OAK_PLANKS)
  });
  defBlock(B.FURNACE, 'Furnace', {
    hardness: 3.5, tool: 'pickaxe', minTier: 1, directional: true, material: 'stone',
    faces: frontFaces(T.FURNACE_TOP, T.FURNACE_SIDE, T.FURNACE_FRONT)
  });
  defBlock(B.FURNACE_LIT, 'Lit Furnace', {
    light: 13, hardness: 3.5, tool: 'pickaxe', minTier: 1, directional: true, drop: B.FURNACE, material: 'stone',
    faces: frontFaces(T.FURNACE_TOP, T.FURNACE_SIDE, T.FURNACE_LIT_FRONT)
  });
  defBlock(B.CHEST, 'Chest', {
    opaque: false, customModel: 'chest', directional: true, hardness: 2.5, tool: 'axe', material: 'wood',
    faces: frontFaces(T.CHEST_TOP, T.CHEST_SIDE, T.CHEST_FRONT)
  });
  defBlock(B.TORCH, 'Torch', {
    solid: false, opaque: false, cutout: true, light: 14, hardness: 0, material: 'wood',
    faces: allFaces(T.TORCH)
  });
  defBlock(B.GLASS, 'Glass', {
    opaque: false, translucent: true, hardness: 0.3, drop: 0, dropCount: 0, material: 'glass',
    faces: allFaces(T.GLASS)
  });
  defBlock(B.BRICKS, 'Bricks', {
    hardness: 2.0, tool: 'pickaxe', minTier: 1, material: 'stone',
    faces: allFaces(T.BRICKS)
  });
  defBlock(B.TNT, 'TNT', {
    hardness: 0, material: 'plant',
    faces: pillarFaces(T.TNT_TOP, T.TNT_SIDE, T.TNT_BOTTOM)
  });
  defBlock(B.CACTUS, 'Cactus', {
    hardness: 0.4, material: 'plant',
    faces: pillarFaces(T.CACTUS_TOP, T.CACTUS_SIDE)
  });
  defBlock(B.TALL_GRASS, 'Tall Grass', {
    solid: false, opaque: false, cutout: true, cross: true, hardness: 0, drop: 0, dropCount: 0, material: 'plant',
    faces: allFaces(T.TALL_GRASS)
  });
  defBlock(B.POPPY, 'Poppy', {
    solid: false, opaque: false, cutout: true, cross: true, hardness: 0, material: 'plant',
    faces: allFaces(T.POPPY)
  });
  defBlock(B.DANDELION, 'Dandelion', {
    solid: false, opaque: false, cutout: true, cross: true, hardness: 0, material: 'plant',
    faces: allFaces(T.DANDELION)
  });
  defBlock(B.SUGAR_CANE, 'Sugar Cane', {
    solid: false, opaque: false, cutout: true, cross: true, hardness: 0, material: 'plant',
    faces: allFaces(T.SUGAR_CANE)
  });
  defBlock(B.LADDER, 'Ladder', {
    solid: false, opaque: false, cutout: true, climbable: true, directional: true, hardness: 0.4, tool: 'axe', material: 'wood',
    faces: allFaces(T.LADDER)
  });
  defBlock(B.WOOL, 'White Wool', {
    hardness: 0.8, material: 'wool',
    faces: allFaces(T.WOOL)
  });
  defBlock(B.OBSIDIAN, 'Obsidian', {
    solid: true, opaque: true, hardness: 12.0, tool: 'pickaxe', minTier: 4, blastResist: 1200,
    drop: B.OBSIDIAN, material: 'stone',
    faces: allFaces(T.OBSIDIAN)
  });
  defBlock(B.NETHERRACK, 'Netherrack', {
    solid: true, opaque: true, hardness: 0.5, tool: 'pickaxe', minTier: 1,
    drop: B.NETHERRACK, material: 'stone',
    faces: allFaces(T.NETHERRACK)
  });
  defBlock(B.GLOWSTONE, 'Glowstone', {
    solid: true, opaque: true, hardness: 0.4, light: 15,
    drop: B.GLOWSTONE, material: 'glass',
    faces: allFaces(T.GLOWSTONE)
  });
  defBlock(B.PORTAL, 'Nether Portal', {
    solid: false, opaque: false, translucent: true, hardness: -1, light: 11,
    drop: 0, dropCount: 0, isPortal: true, material: 'glass',
    faces: allFaces(T.PORTAL)
  });
  defBlock(B.OAK_DOOR_CLOSED, 'Oak Door', {
    solid: true, opaque: false, cutout: true, directional: true, hardness: 3.0, tool: 'axe',
    drop: B.OAK_DOOR_CLOSED, isDoor: true, doorOpen: false, material: 'wood',
    faces: allFaces(T.OAK_DOOR)
  });
  defBlock(B.OAK_DOOR_OPEN, 'Oak Door (Open)', {
    solid: false, opaque: false, cutout: true, directional: true, hardness: 3.0, tool: 'axe',
    drop: B.OAK_DOOR_CLOSED, isDoor: true, doorOpen: true, material: 'wood',
    faces: allFaces(T.OAK_DOOR)
  });
  defBlock(B.OAK_FENCE, 'Oak Fence', {
    solid: true, opaque: false, cutout: true, hardness: 2.0, tool: 'axe',
    drop: B.OAK_FENCE, isFence: true, material: 'wood',
    faces: allFaces(T.OAK_FENCE)
  });
  defBlock(B.OAK_SLAB, 'Oak Slab', {
    solid: true, opaque: false, hardness: 2.0, tool: 'axe',
    drop: B.OAK_SLAB, isSlab: true, material: 'wood',
    faces: allFaces(T.OAK_PLANKS)
  });
  defBlock(B.COBBLE_SLAB, 'Cobblestone Slab', {
    solid: true, opaque: false, hardness: 2.0, tool: 'pickaxe', minTier: 1,
    drop: B.COBBLE_SLAB, isSlab: true, material: 'stone',
    faces: allFaces(T.COBBLESTONE)
  });
  defBlock(B.BED, 'Red Bed', {
    solid: true, opaque: false, directional: true, hardness: 0.5,
    drop: B.BED, isBed: true, material: 'wood',
    faces: pillarFaces(T.BED_TOP, T.BED_SIDE, T.OAK_PLANKS)
  });
  defBlock(B.MOSSY_COBBLE, 'Mossy Cobblestone', {
    solid: true, opaque: true, hardness: 2.0, tool: 'pickaxe', minTier: 1,
    drop: B.MOSSY_COBBLE, material: 'stone',
    faces: allFaces(T.MOSSY_COBBLE)
  });
  defBlock(B.FIRE, 'Fire', {
    solid: false, opaque: false, cutout: true, cross: true, hardness: 0.0, light: 15,
    drop: 0, dropCount: 0, isFire: true, material: 'plant',
    faces: allFaces(T.FIRE)
  });

  // --- v3 Blocks 55..73 ---
  defBlock(B.OAK_STAIRS, 'Oak Stairs', {
    solid: true, opaque: false, customModel: 'stairs', isStairs: true, directional: true,
    hardness: 2.0, tool: 'axe', drop: B.OAK_STAIRS, material: 'wood',
    faces: allFaces(T.OAK_PLANKS)
  });
  defBlock(B.COBBLE_STAIRS, 'Cobblestone Stairs', {
    solid: true, opaque: false, customModel: 'stairs', isStairs: true, directional: true,
    hardness: 2.0, tool: 'pickaxe', minTier: 1, drop: B.COBBLE_STAIRS, material: 'stone',
    faces: allFaces(T.COBBLESTONE)
  });
  defBlock(B.BOOKSHELF, 'Bookshelf', {
    solid: true, opaque: true, hardness: 1.5, tool: 'axe', drop: B.BOOKSHELF, material: 'wood',
    faces: pillarFaces(T.OAK_PLANKS, T.BOOKSHELF_SIDE, T.OAK_PLANKS)
  });
  defBlock(B.LAPIS_ORE, 'Lapis Lazuli Ore', {
    solid: true, opaque: true, hardness: 3.0, tool: 'pickaxe', minTier: 2,
    drop: I.LAPIS_LAZULI, dropCount: 4, dropMin: 4, dropMax: 8, material: 'stone',
    faces: allFaces(T.LAPIS_ORE)
  });
  defBlock(B.EMERALD_ORE, 'Emerald Ore', {
    solid: true, opaque: true, hardness: 3.0, tool: 'pickaxe', minTier: 3,
    drop: I.EMERALD, dropCount: 1, material: 'stone',
    faces: allFaces(T.EMERALD_ORE)
  });
  defBlock(B.END_STONE, 'End Stone', {
    solid: true, opaque: true, hardness: 3.0, blastResist: 45, tool: 'pickaxe', minTier: 1,
    drop: B.END_STONE, material: 'stone',
    faces: allFaces(T.END_STONE)
  });
  defBlock(B.END_PORTAL_FRAME, 'End Portal Frame', {
    solid: true, opaque: false, customModel: 'end_portal_frame', directional: true,
    hardness: -1, blastResist: 3600000, drop: 0, dropCount: 0, material: 'stone',
    faces: pillarFaces(T.END_PORTAL_FRAME_TOP, T.END_PORTAL_FRAME_SIDE, T.END_STONE)
  });
  defBlock(B.END_PORTAL, 'End Portal', {
    solid: false, opaque: false, translucent: true, customModel: 'end_portal', isEndPortal: true,
    light: 15, hardness: -1, blastResist: 3600000, drop: 0, dropCount: 0, material: 'glass',
    faces: allFaces(T.END_PORTAL_STARFIELD)
  });
  defBlock(B.ENCHANTING_TABLE, 'Enchanting Table', {
    solid: true, opaque: false, customModel: 'enchanting_table',
    light: 7, hardness: 5.0, blastResist: 1200, tool: 'pickaxe', minTier: 1,
    drop: B.ENCHANTING_TABLE, material: 'stone',
    faces: pillarFaces(T.ENCHANTING_TOP, T.ENCHANTING_SIDE, T.ENCHANTING_BOTTOM)
  });
  defBlock(B.FARMLAND, 'Farmland', {
    solid: true, opaque: false, customModel: 'farmland',
    hardness: 0.6, tool: 'shovel', drop: B.DIRT, material: 'dirt',
    faces: pillarFaces(T.FARMLAND_DRY, T.DIRT, T.DIRT)
  });
  defBlock(B.WHEAT, 'Wheat Crops', {
    solid: false, opaque: false, cutout: true, customModel: 'wheat',
    hardness: 0.05, drop: I.WHEAT_SEEDS, material: 'plant',
    faces: allFaces(T.WHEAT_3)
  });
  defBlock(B.REDSTONE_WIRE, 'Redstone Wire', {
    solid: false, opaque: false, cutout: true, customModel: 'redstone_wire',
    hardness: 0.05, drop: I.REDSTONE, material: 'stone',
    faces: allFaces(T.REDSTONE_WIRE_DOT)
  });
  defBlock(B.REDSTONE_TORCH, 'Redstone Torch', {
    solid: false, opaque: false, cutout: true, customModel: 'redstone_torch',
    light: 7, hardness: 0.05, drop: B.REDSTONE_TORCH, material: 'wood',
    faces: allFaces(T.REDSTONE_TORCH_ON)
  });
  defBlock(B.LEVER, 'Lever', {
    solid: false, opaque: false, cutout: true, customModel: 'lever',
    hardness: 0.5, drop: B.LEVER, material: 'stone',
    faces: allFaces(T.LEVER_BASE)
  });
  defBlock(B.STONE_BUTTON, 'Stone Button', {
    solid: false, opaque: false, customModel: 'button',
    hardness: 0.5, drop: B.STONE_BUTTON, material: 'stone',
    faces: allFaces(T.STONE)
  });
  defBlock(B.PRESSURE_PLATE, 'Stone Pressure Plate', {
    solid: false, opaque: false, customModel: 'pressure_plate',
    hardness: 0.5, tool: 'pickaxe', drop: B.PRESSURE_PLATE, material: 'stone',
    faces: allFaces(T.STONE)
  });
  defBlock(B.REDSTONE_LAMP, 'Redstone Lamp', {
    solid: true, opaque: true, hardness: 0.3, drop: B.REDSTONE_LAMP, material: 'glass',
    faces: allFaces(T.REDSTONE_LAMP_OFF)
  });
  defBlock(B.REDSTONE_LAMP_LIT, 'Lit Redstone Lamp', {
    solid: true, opaque: true, light: 15, hardness: 0.3, drop: B.REDSTONE_LAMP, material: 'glass',
    faces: allFaces(T.REDSTONE_LAMP_ON)
  });
  defBlock(B.DRAGON_EGG, 'Dragon Egg', {
    solid: true, opaque: false, gravity: true, customModel: 'dragon_egg',
    light: 4, hardness: 3.0, blastResist: 45, drop: B.DRAGON_EGG, material: 'stone',
    faces: allFaces(T.DRAGON_EGG)
  });

  // --- Wave 2 Core Blocks (74..99) ---
  defBlock(B.ANVIL, 'Anvil', {
    solid: true, opaque: false, gravity: true, customModel: 'anvil', directional: true,
    hardness: 5.0, blastResist: 1200, tool: 'pickaxe', minTier: 1, drops: B.ANVIL, material: 'stone',
    faces: pillarFaces(T.ANVIL_TOP, T.ANVIL_SIDE, T.ANVIL_SIDE)
  });
  defBlock(B.BREWING_STAND, 'Brewing Stand', {
    solid: true, opaque: false, cutout: true, customModel: 'brewing_stand',
    light: 1, hardness: 0.5, tool: 'pickaxe', minTier: 1, drops: B.BREWING_STAND, material: 'stone',
    faces: pillarFaces(T.BREWING_STAND, T.BREWING_STAND, T.BREWING_BASE)
  });
  defBlock(B.NETHER_BRICK, 'Nether Bricks', {
    solid: true, opaque: true, hardness: 2.0, tool: 'pickaxe', minTier: 1, drops: B.NETHER_BRICK, material: 'stone',
    faces: allFaces(T.NETHER_BRICK)
  });
  defBlock(B.NETHER_WART, 'Nether Wart', {
    solid: false, opaque: false, cutout: true, customModel: 'nether_wart',
    hardness: 0.05, drops: I.NETHER_WART_ITEM, material: 'plant',
    faces: allFaces(T.NETHER_WART_3)
  });
  defBlock(B.SOUL_SAND, 'Soul Sand', {
    solid: true, opaque: true, hardness: 0.5, tool: 'shovel', slowWalk: 0.55, drops: B.SOUL_SAND, material: 'sand',
    faces: allFaces(T.SOUL_SAND)
  });
  defBlock(B.STONE_BRICKS, 'Stone Bricks', {
    solid: true, opaque: true, hardness: 1.5, tool: 'pickaxe', minTier: 1, drops: B.STONE_BRICKS, material: 'stone',
    faces: allFaces(T.STONE_BRICKS)
  });
  defBlock(B.IRON_BARS, 'Iron Bars', {
    solid: true, opaque: false, cutout: true, customModel: 'pane',
    hardness: 5.0, tool: 'pickaxe', minTier: 1, drops: B.IRON_BARS, material: 'stone',
    faces: allFaces(T.IRON_BARS)
  });
  defBlock(B.WITHER_SKULL_BLOCK, 'Wither Skeleton Skull', {
    solid: true, opaque: false, customModel: 'wither_skull', directional: true,
    hardness: 1.0, drops: I.WITHER_SKELETON_SKULL, material: 'stone',
    faces: frontFaces(T.WITHER_SKULL_SIDE, T.WITHER_SKULL_SIDE, T.WITHER_SKULL_FRONT)
  });
  defBlock(B.RAIL, 'Rail', {
    solid: false, opaque: false, cutout: true, customModel: 'rail',
    hardness: 0.7, tool: 'pickaxe', drops: B.RAIL, material: 'stone',
    faces: allFaces(T.RAIL_STRAIGHT)
  });
  defBlock(B.POWERED_RAIL, 'Powered Rail', {
    solid: false, opaque: false, cutout: true, customModel: 'powered_rail',
    hardness: 0.7, tool: 'pickaxe', drops: B.POWERED_RAIL, material: 'stone',
    faces: allFaces(T.POWERED_RAIL_OFF)
  });
  defBlock(B.PISTON, 'Piston', {
    solid: true, opaque: false, customModel: 'piston', directional: true,
    hardness: 1.5, tool: 'pickaxe', drops: B.PISTON, material: 'stone',
    faces: pillarFaces(T.PISTON_TOP, T.PISTON_SIDE, T.PISTON_BOTTOM)
  });
  defBlock(B.STICKY_PISTON, 'Sticky Piston', {
    solid: true, opaque: false, customModel: 'sticky_piston', directional: true,
    hardness: 1.5, tool: 'pickaxe', drops: B.STICKY_PISTON, material: 'stone',
    faces: pillarFaces(T.PISTON_TOP_STICKY, T.PISTON_SIDE, T.PISTON_BOTTOM)
  });
  defBlock(B.PISTON_HEAD, 'Piston Head', {
    solid: true, opaque: false, customModel: 'piston_head', directional: true,
    hardness: 1.5, drops: 0, dropCount: 0, material: 'stone',
    faces: pillarFaces(T.PISTON_TOP, T.PISTON_SIDE, T.PISTON_INNER)
  });
  defBlock(B.REPEATER, 'Redstone Repeater', {
    solid: false, opaque: false, cutout: true, customModel: 'repeater', directional: true,
    hardness: 0.1, drops: B.REPEATER, material: 'stone',
    faces: allFaces(T.REPEATER_OFF)
  });
  defBlock(B.ENDER_CHEST, 'Ender Chest', {
    solid: true, opaque: false, customModel: 'ender_chest', directional: true,
    light: 7, hardness: 22.5, blastResist: 600, tool: 'pickaxe', minTier: 1,
    drops: B.OBSIDIAN, dropCount: 8, material: 'stone',
    faces: frontFaces(T.ENDER_CHEST_TOP, T.ENDER_CHEST_SIDE, T.ENDER_CHEST_FRONT)
  });
  defBlock(B.JUKEBOX, 'Jukebox', {
    solid: true, opaque: true, customModel: 'jukebox',
    hardness: 2.0, tool: 'axe', drops: B.JUKEBOX, material: 'wood',
    faces: pillarFaces(T.JUKEBOX_TOP, T.JUKEBOX_SIDE, T.JUKEBOX_SIDE)
  });
  defBlock(B.NOTE_BLOCK, 'Note Block', {
    solid: true, opaque: true, hardness: 0.8, tool: 'axe', drops: B.NOTE_BLOCK, material: 'wood',
    faces: allFaces(T.NOTE_BLOCK)
  });
  defBlock(B.LANTERN, 'Lantern', {
    solid: false, opaque: false, cutout: true, customModel: 'lantern',
    light: 15, hardness: 3.5, tool: 'pickaxe', drops: B.LANTERN, material: 'stone',
    faces: pillarFaces(T.LANTERN_TOP, T.LANTERN_SIDE, T.LANTERN_TOP)
  });
  defBlock(B.CAMPFIRE, 'Campfire', {
    solid: true, opaque: false, cutout: true, customModel: 'campfire', directional: true,
    light: 15, hardness: 2.0, tool: 'axe', drops: I.COAL, dropCount: 2, material: 'wood',
    faces: pillarFaces(T.CAMPFIRE_FIRE, T.CAMPFIRE_LOG, T.CAMPFIRE_ASH)
  });
  defBlock(B.OAK_TRAPDOOR, 'Oak Trapdoor', {
    solid: true, opaque: false, cutout: true, customModel: 'trapdoor', directional: true,
    hardness: 3.0, tool: 'axe', drops: B.OAK_TRAPDOOR, material: 'wood',
    faces: allFaces(T.OAK_TRAPDOOR)
  });
  defBlock(B.OAK_SIGN, 'Oak Sign', {
    solid: false, opaque: false, customModel: 'sign', directional: true,
    hardness: 1.0, tool: 'axe', drops: B.OAK_SIGN, material: 'wood',
    faces: allFaces(T.OAK_SIGN)
  });
  defBlock(B.GLASS_PANE, 'Glass Pane', {
    solid: true, opaque: false, translucent: true, customModel: 'pane',
    hardness: 0.3, drops: B.GLASS_PANE, material: 'glass',
    faces: allFaces(T.GLASS)
  });
  defBlock(B.CARPET, 'White Carpet', {
    solid: false, opaque: false, customModel: 'carpet',
    hardness: 0.1, drops: B.CARPET, material: 'wool',
    faces: allFaces(T.WOOL)
  });
  defBlock(B.LILY_PAD, 'Lily Pad', {
    solid: true, opaque: false, cutout: true, customModel: 'lily_pad',
    hardness: 0.05, drops: B.LILY_PAD, material: 'plant',
    faces: allFaces(T.LILY_PAD)
  });
  defBlock(B.BAMBOO, 'Bamboo', {
    solid: true, opaque: false, cutout: true, customModel: 'bamboo',
    hardness: 1.0, tool: 'axe', drops: B.BAMBOO, material: 'wood',
    faces: pillarFaces(T.BAMBOO_LEAVES, T.BAMBOO_STALK, T.BAMBOO_STALK)
  });
  defBlock(B.SOUL_FIRE, 'Soul Fire', {
    solid: false, opaque: false, cutout: true, cross: true, customModel: 'fire',
    isFire: true, light: 10, hardness: 0.05, drops: 0, dropCount: 0, material: 'plant',
    faces: allFaces(T.SOUL_FIRE)
  });

  // --- Wave 2 Biome, Decorative, Storage & Colored Blocks (190..237) ---
  defBlock(B.JUNGLE_LOG, 'Jungle Log', {
    solid: true, opaque: true, hardness: 2.0, tool: 'axe', drops: B.JUNGLE_LOG, material: 'wood',
    faces: pillarFaces(T.JUNGLE_LOG_TOP, T.JUNGLE_LOG_SIDE)
  });
  defBlock(B.JUNGLE_PLANKS, 'Jungle Planks', {
    solid: true, opaque: true, hardness: 2.0, tool: 'axe', drops: B.JUNGLE_PLANKS, material: 'wood',
    faces: allFaces(T.JUNGLE_PLANKS)
  });
  defBlock(B.JUNGLE_LEAVES, 'Jungle Leaves', {
    solid: true, opaque: false, cutout: true, customModel: 'leaves',
    hardness: 0.2, drops: 0, dropCount: 0, material: 'leaves',
    faces: allFaces(T.JUNGLE_LEAVES_GRAY)
  });
  defBlock(B.MELON, 'Melon', {
    solid: true, opaque: true, hardness: 1.0, tool: 'axe',
    drops: I.MELON_SLICE, dropMin: 3, dropMax: 7, material: 'wood',
    faces: pillarFaces(T.MELON_TOP, T.MELON_SIDE)
  });
  defBlock(B.ACACIA_LOG, 'Acacia Log', {
    solid: true, opaque: true, hardness: 2.0, tool: 'axe', drops: B.ACACIA_LOG, material: 'wood',
    faces: pillarFaces(T.ACACIA_LOG_TOP, T.ACACIA_LOG_SIDE)
  });
  defBlock(B.ACACIA_PLANKS, 'Acacia Planks', {
    solid: true, opaque: true, hardness: 2.0, tool: 'axe', drops: B.ACACIA_PLANKS, material: 'wood',
    faces: allFaces(T.ACACIA_PLANKS)
  });
  defBlock(B.ACACIA_LEAVES, 'Acacia Leaves', {
    solid: true, opaque: false, cutout: true, customModel: 'leaves',
    hardness: 0.2, drops: 0, dropCount: 0, material: 'leaves',
    faces: allFaces(T.ACACIA_LEAVES_GRAY)
  });
  defBlock(B.TERRACOTTA, 'Terracotta', {
    solid: true, opaque: true, hardness: 1.25, tool: 'pickaxe', minTier: 1, drops: B.TERRACOTTA, material: 'stone',
    faces: allFaces(T.TERRACOTTA_0)
  });
  defBlock(B.RED_SAND, 'Red Sand', {
    solid: true, opaque: true, gravity: true, hardness: 0.5, tool: 'shovel', drops: B.RED_SAND, material: 'sand',
    faces: allFaces(T.RED_SAND)
  });
  defBlock(B.CHERRY_LOG, 'Cherry Log', {
    solid: true, opaque: true, hardness: 2.0, tool: 'axe', drops: B.CHERRY_LOG, material: 'wood',
    faces: pillarFaces(T.CHERRY_LOG_TOP, T.CHERRY_LOG_SIDE)
  });
  defBlock(B.CHERRY_PLANKS, 'Cherry Planks', {
    solid: true, opaque: true, hardness: 2.0, tool: 'axe', drops: B.CHERRY_PLANKS, material: 'wood',
    faces: allFaces(T.CHERRY_PLANKS)
  });
  defBlock(B.CHERRY_LEAVES, 'Cherry Leaves', {
    solid: true, opaque: false, cutout: true, customModel: 'leaves',
    hardness: 0.2, drops: 0, dropCount: 0, material: 'leaves',
    faces: allFaces(T.CHERRY_LEAVES)
  });
  defBlock(B.CRIMSON_NYLIUM, 'Crimson Nylium', {
    solid: true, opaque: true, hardness: 0.4, tool: 'pickaxe', minTier: 1, drops: B.NETHERRACK, material: 'stone',
    faces: pillarFaces(T.CRIMSON_NYLIUM_TOP, T.CRIMSON_NYLIUM_SIDE, T.NETHERRACK)
  });
  defBlock(B.CRIMSON_STEM, 'Crimson Stem', {
    solid: true, opaque: true, hardness: 2.0, tool: 'axe', drops: B.CRIMSON_STEM, material: 'wood',
    faces: pillarFaces(T.CRIMSON_STEM_TOP, T.CRIMSON_STEM_SIDE)
  });
  defBlock(B.CRIMSON_PLANKS, 'Crimson Planks', {
    solid: true, opaque: true, hardness: 2.0, tool: 'axe', drops: B.CRIMSON_PLANKS, material: 'wood',
    faces: allFaces(T.CRIMSON_PLANKS)
  });
  defBlock(B.CRIMSON_WART_BLOCK, 'Crimson Wart Block', {
    solid: true, opaque: true, hardness: 1.0, tool: 'hoe', drops: B.CRIMSON_WART_BLOCK, material: 'plant',
    faces: allFaces(T.CRIMSON_WART_BLOCK)
  });
  defBlock(B.SHROOMLIGHT, 'Shroomlight', {
    solid: true, opaque: true, light: 15, hardness: 1.0, tool: 'hoe', drops: B.SHROOMLIGHT, material: 'plant',
    faces: allFaces(T.SHROOMLIGHT)
  });
  defBlock(B.WARPED_NYLIUM, 'Warped Nylium', {
    solid: true, opaque: true, hardness: 0.4, tool: 'pickaxe', minTier: 1, drops: B.NETHERRACK, material: 'stone',
    faces: pillarFaces(T.WARPED_NYLIUM_TOP, T.WARPED_NYLIUM_SIDE, T.NETHERRACK)
  });
  defBlock(B.WARPED_STEM, 'Warped Stem', {
    solid: true, opaque: true, hardness: 2.0, tool: 'axe', drops: B.WARPED_STEM, material: 'wood',
    faces: pillarFaces(T.WARPED_STEM_TOP, T.WARPED_STEM_SIDE)
  });
  defBlock(B.WARPED_PLANKS, 'Warped Planks', {
    solid: true, opaque: true, hardness: 2.0, tool: 'axe', drops: B.WARPED_PLANKS, material: 'wood',
    faces: allFaces(T.WARPED_PLANKS)
  });
  defBlock(B.WARPED_WART_BLOCK, 'Warped Wart Block', {
    solid: true, opaque: true, hardness: 1.0, tool: 'hoe', drops: B.WARPED_WART_BLOCK, material: 'plant',
    faces: allFaces(T.WARPED_WART_BLOCK)
  });
  defBlock(B.BASALT, 'Basalt', {
    solid: true, opaque: true, hardness: 1.25, tool: 'pickaxe', minTier: 1, drops: B.BASALT, material: 'stone',
    faces: pillarFaces(T.BASALT_TOP, T.BASALT_SIDE)
  });
  defBlock(B.WOOL_RED, 'Red Wool', {
    solid: true, opaque: true, hardness: 0.8, drops: B.WOOL_RED, material: 'wool',
    faces: allFaces(T.WOOL_RED)
  });
  defBlock(B.WOOL_BLUE, 'Blue Wool', {
    solid: true, opaque: true, hardness: 0.8, drops: B.WOOL_BLUE, material: 'wool',
    faces: allFaces(T.WOOL_BLUE)
  });
  defBlock(B.WOOL_GREEN, 'Green Wool', {
    solid: true, opaque: true, hardness: 0.8, drops: B.WOOL_GREEN, material: 'wool',
    faces: allFaces(T.WOOL_GREEN)
  });
  defBlock(B.WOOL_YELLOW, 'Yellow Wool', {
    solid: true, opaque: true, hardness: 0.8, drops: B.WOOL_YELLOW, material: 'wool',
    faces: allFaces(T.WOOL_YELLOW)
  });
  defBlock(B.WOOL_BLACK, 'Black Wool', {
    solid: true, opaque: true, hardness: 0.8, drops: B.WOOL_BLACK, material: 'wool',
    faces: allFaces(T.WOOL_BLACK)
  });
  defBlock(B.WOOL_PURPLE, 'Purple Wool', {
    solid: true, opaque: true, hardness: 0.8, drops: B.WOOL_PURPLE, material: 'wool',
    faces: allFaces(T.WOOL_PURPLE)
  });
  defBlock(B.WOOL_CYAN, 'Cyan Wool', {
    solid: true, opaque: true, hardness: 0.8, drops: B.WOOL_CYAN, material: 'wool',
    faces: allFaces(T.WOOL_CYAN)
  });
  defBlock(B.CONCRETE_WHITE, 'White Concrete', {
    solid: true, opaque: true, hardness: 1.8, tool: 'pickaxe', minTier: 1, drops: B.CONCRETE_WHITE, material: 'stone',
    faces: allFaces(T.CONCRETE_WHITE)
  });
  defBlock(B.CONCRETE_RED, 'Red Concrete', {
    solid: true, opaque: true, hardness: 1.8, tool: 'pickaxe', minTier: 1, drops: B.CONCRETE_RED, material: 'stone',
    faces: allFaces(T.CONCRETE_RED)
  });
  defBlock(B.CONCRETE_BLUE, 'Blue Concrete', {
    solid: true, opaque: true, hardness: 1.8, tool: 'pickaxe', minTier: 1, drops: B.CONCRETE_BLUE, material: 'stone',
    faces: allFaces(T.CONCRETE_BLUE)
  });
  defBlock(B.CONCRETE_GREEN, 'Green Concrete', {
    solid: true, opaque: true, hardness: 1.8, tool: 'pickaxe', minTier: 1, drops: B.CONCRETE_GREEN, material: 'stone',
    faces: allFaces(T.CONCRETE_GREEN)
  });
  defBlock(B.CONCRETE_YELLOW, 'Yellow Concrete', {
    solid: true, opaque: true, hardness: 1.8, tool: 'pickaxe', minTier: 1, drops: B.CONCRETE_YELLOW, material: 'stone',
    faces: allFaces(T.CONCRETE_YELLOW)
  });
  defBlock(B.CONCRETE_BLACK, 'Black Concrete', {
    solid: true, opaque: true, hardness: 1.8, tool: 'pickaxe', minTier: 1, drops: B.CONCRETE_BLACK, material: 'stone',
    faces: allFaces(T.CONCRETE_BLACK)
  });
  defBlock(B.CONCRETE_PURPLE, 'Purple Concrete', {
    solid: true, opaque: true, hardness: 1.8, tool: 'pickaxe', minTier: 1, drops: B.CONCRETE_PURPLE, material: 'stone',
    faces: allFaces(T.CONCRETE_PURPLE)
  });
  defBlock(B.CONCRETE_CYAN, 'Cyan Concrete', {
    solid: true, opaque: true, hardness: 1.8, tool: 'pickaxe', minTier: 1, drops: B.CONCRETE_CYAN, material: 'stone',
    faces: allFaces(T.CONCRETE_CYAN)
  });
  defBlock(B.GOLD_BLOCK, 'Block of Gold', {
    solid: true, opaque: true, hardness: 3.0, tool: 'pickaxe', minTier: 3, drops: B.GOLD_BLOCK, material: 'stone',
    faces: allFaces(T.GOLD_BLOCK)
  });
  defBlock(B.IRON_BLOCK, 'Block of Iron', {
    solid: true, opaque: true, hardness: 5.0, tool: 'pickaxe', minTier: 2, drops: B.IRON_BLOCK, material: 'stone',
    faces: allFaces(T.IRON_BLOCK)
  });
  defBlock(B.DIAMOND_BLOCK, 'Block of Diamond', {
    solid: true, opaque: true, hardness: 5.0, tool: 'pickaxe', minTier: 3, drops: B.DIAMOND_BLOCK, material: 'stone',
    faces: allFaces(T.DIAMOND_BLOCK)
  });
  defBlock(B.NETHER_BRICK_FENCE, 'Nether Brick Fence', {
    solid: true, opaque: false, cutout: true, isFence: true, customModel: 'fence',
    hardness: 2.0, tool: 'pickaxe', minTier: 1, drops: B.NETHER_BRICK_FENCE, material: 'stone',
    faces: allFaces(T.NETHER_BRICK)
  });
  defBlock(B.CARPET_RED, 'Red Carpet', {
    solid: false, opaque: false, customModel: 'carpet', hardness: 0.1, drops: B.CARPET_RED, material: 'wool',
    faces: allFaces(T.WOOL_RED)
  });
  defBlock(B.CARPET_BLUE, 'Blue Carpet', {
    solid: false, opaque: false, customModel: 'carpet', hardness: 0.1, drops: B.CARPET_BLUE, material: 'wool',
    faces: allFaces(T.WOOL_BLUE)
  });
  defBlock(B.CARPET_GREEN, 'Green Carpet', {
    solid: false, opaque: false, customModel: 'carpet', hardness: 0.1, drops: B.CARPET_GREEN, material: 'wool',
    faces: allFaces(T.WOOL_GREEN)
  });
  defBlock(B.CARPET_YELLOW, 'Yellow Carpet', {
    solid: false, opaque: false, customModel: 'carpet', hardness: 0.1, drops: B.CARPET_YELLOW, material: 'wool',
    faces: allFaces(T.WOOL_YELLOW)
  });
  defBlock(B.CARPET_BLACK, 'Black Carpet', {
    solid: false, opaque: false, customModel: 'carpet', hardness: 0.1, drops: B.CARPET_BLACK, material: 'wool',
    faces: allFaces(T.WOOL_BLACK)
  });
  defBlock(B.CARPET_PURPLE, 'Purple Carpet', {
    solid: false, opaque: false, customModel: 'carpet', hardness: 0.1, drops: B.CARPET_PURPLE, material: 'wool',
    faces: allFaces(T.WOOL_PURPLE)
  });
  defBlock(B.CARPET_CYAN, 'Cyan Carpet', {
    solid: false, opaque: false, customModel: 'carpet', hardness: 0.1, drops: B.CARPET_CYAN, material: 'wool',
    faces: allFaces(T.WOOL_CYAN)
  });

  // --- v4 Villages & Economy Blocks ---
  defBlock(B.EMERALD_BLOCK, 'Block of Emerald', {
    solid: true, opaque: true, hardness: 5.0, blastResist: 30, tool: 'pickaxe', minTier: 3,
    drop: B.EMERALD_BLOCK, material: 'stone',
    faces: allFaces(T.EMERALD_BLOCK)
  });
  defBlock(B.BELL, 'Bell', {
    solid: true, opaque: false, cutout: true, cross: true, hardness: 5.0, blastResist: 25,
    tool: 'pickaxe', minTier: 1, drop: B.BELL, material: 'stone',
    faces: allFaces(T.BELL)
  });
  defBlock(B.HAY_BALE, 'Hay Bale', {
    solid: true, opaque: true, hardness: 0.5, tool: 'hoe', drop: B.HAY_BALE, material: 'plant',
    faces: pillarFaces(T.HAY_BALE_TOP, T.HAY_BALE_SIDE, T.HAY_BALE_TOP)
  });
  defBlock(B.PATH_BLOCK, 'Dirt Path', {
    solid: true, opaque: true, hardness: 0.65, tool: 'shovel', drop: B.DIRT, material: 'dirt',
    faces: pillarFaces(T.PATH_TOP, T.PATH_SIDE, T.DIRT)
  });

  // --- v4 Deep Caves, Lush Caves, Amethyst Geodes & Deep Dark Blocks ---
  defBlock(B.DEEPSLATE, 'Deepslate', {
    solid: true, opaque: true, hardness: 3.0, blastResist: 30, tool: 'pickaxe', minTier: 1,
    drop: B.DEEPSLATE, material: 'stone',
    faces: pillarFaces(T.DEEPSLATE_TOP, T.DEEPSLATE_SIDE, T.DEEPSLATE_TOP)
  });
  defBlock(B.DEEPSLATE_DIAMOND_ORE, 'Deepslate Diamond Ore', {
    solid: true, opaque: true, hardness: 4.5, blastResist: 15, tool: 'pickaxe', minTier: 3,
    drop: I.DIAMOND, dropCount: 1, material: 'stone',
    faces: allFaces(T.DEEPSLATE_DIAMOND_ORE)
  });
  defBlock(B.DEEPSLATE_EMERALD_ORE, 'Deepslate Emerald Ore', {
    solid: true, opaque: true, hardness: 4.5, blastResist: 15, tool: 'pickaxe', minTier: 3,
    drop: I.EMERALD, dropCount: 1, material: 'stone',
    faces: allFaces(T.DEEPSLATE_EMERALD_ORE)
  });
  defBlock(B.MOSS_BLOCK, 'Moss Block', {
    solid: true, opaque: true, hardness: 0.1, tool: 'hoe', drop: B.MOSS_BLOCK, material: 'plant',
    faces: allFaces(T.MOSS_BLOCK)
  });
  defBlock(B.GLOW_BERRIES_VINE, 'Glow Berries Vine', {
    solid: false, opaque: false, cutout: true, cross: true, climbable: true, hardness: 0.0,
    light: 14, drop: I.GLOW_BERRIES, dropCount: 1, material: 'plant',
    faces: allFaces(T.GLOW_BERRIES_VINE)
  });
  defBlock(B.DRIPLEAF, 'Big Dripleaf', {
    solid: false, opaque: false, cutout: true, cross: true, hardness: 0.1,
    drop: B.DRIPLEAF, material: 'plant',
    faces: allFaces(T.DRIPLEAF)
  });
  defBlock(B.SPORE_BLOSSOM, 'Spore Blossom', {
    solid: false, opaque: false, cutout: true, cross: true, hardness: 0.0, light: 3,
    drop: B.SPORE_BLOSSOM, material: 'plant',
    faces: allFaces(T.SPORE_BLOSSOM)
  });
  defBlock(B.SMOOTH_BASALT, 'Smooth Basalt', {
    solid: true, opaque: true, hardness: 1.25, blastResist: 21, tool: 'pickaxe', minTier: 1,
    drop: B.SMOOTH_BASALT, material: 'stone',
    faces: allFaces(T.SMOOTH_BASALT)
  });
  defBlock(B.CALCITE, 'Calcite', {
    solid: true, opaque: true, hardness: 0.75, blastResist: 3.75, tool: 'pickaxe', minTier: 1,
    drop: B.CALCITE, material: 'stone',
    faces: allFaces(T.CALCITE)
  });
  defBlock(B.AMETHYST_BLOCK, 'Block of Amethyst', {
    solid: true, opaque: true, hardness: 1.5, blastResist: 7.5, tool: 'pickaxe', minTier: 1,
    drop: B.AMETHYST_BLOCK, material: 'glass',
    faces: allFaces(T.AMETHYST_BLOCK)
  });
  defBlock(B.AMETHYST_CLUSTER, 'Amethyst Cluster', {
    solid: false, opaque: false, cutout: true, cross: true, hardness: 1.5, light: 8,
    tool: 'pickaxe', minTier: 1, drop: I.AMETHYST_SHARD, dropCount: 4, material: 'glass',
    faces: allFaces(T.AMETHYST_CLUSTER)
  });
  defBlock(B.SCULK, 'Sculk', {
    solid: true, opaque: true, hardness: 0.6, tool: 'hoe', drop: B.SCULK, material: 'dirt',
    faces: allFaces(T.SCULK)
  });
  defBlock(B.SCULK_VEIN, 'Sculk Vein', {
    solid: false, opaque: false, customModel: 'carpet', hardness: 0.2,
    drop: B.SCULK_VEIN, material: 'dirt',
    faces: allFaces(T.SCULK_VEIN)
  });
  defBlock(B.SCULK_SENSOR, 'Sculk Sensor', {
    solid: true, opaque: false, isSlab: true, hardness: 1.5, light: 5,
    tool: 'hoe', drop: B.SCULK_SENSOR, material: 'stone',
    faces: pillarFaces(T.SCULK_SENSOR_TOP, T.SCULK_SENSOR_SIDE, T.SCULK)
  });
  defBlock(B.SCULK_SHRIEKER, 'Sculk Shrieker', {
    solid: true, opaque: false, isSlab: true, hardness: 3.0, light: 4,
    tool: 'hoe', drop: B.SCULK_SHRIEKER, material: 'stone',
    faces: pillarFaces(T.SCULK_SHRIEKER_TOP, T.SCULK_SHRIEKER_SIDE, T.SCULK)
  });
  defBlock(B.REINFORCED_DEEPSLATE, 'Reinforced Deepslate', {
    solid: true, opaque: true, hardness: 55.0, blastResist: 1200,
    tool: 'pickaxe', minTier: 4, drop: B.REINFORCED_DEEPSLATE, material: 'stone',
    faces: pillarFaces(T.REINFORCED_DEEPSLATE_TOP, T.REINFORCED_DEEPSLATE_SIDE, T.REINFORCED_DEEPSLATE_TOP)
  });
  defBlock(B.SCULK_CATALYST, 'Sculk Catalyst', {
    solid: true, opaque: true, hardness: 3.0, light: 6,
    tool: 'hoe', drop: B.SCULK_CATALYST, material: 'stone',
    faces: pillarFaces(T.SCULK_CATALYST_TOP, T.SCULK_CATALYST_SIDE, T.SCULK)
  });

  // --- v4 Automation Redstone Blocks ---
  defBlock(B.HOPPER, 'Hopper', {
    solid: true, opaque: true, directional: true, hardness: 3.0, blastResist: 24,
    tool: 'pickaxe', minTier: 1, drop: B.HOPPER, material: 'stone',
    faces: pillarFaces(T.HOPPER_TOP, T.HOPPER_SIDE, T.HOPPER_SIDE)
  });
  defBlock(B.OBSERVER, 'Observer', {
    solid: true, opaque: true, directional: true, hardness: 3.0, blastResist: 15,
    tool: 'pickaxe', minTier: 1, drop: B.OBSERVER, material: 'stone',
    faces: [T.OBSERVER_TOP, T.OBSERVER_TOP, T.OBSERVER_SIDE, T.OBSERVER_SIDE, T.OBSERVER_FRONT, T.OBSERVER_BACK]
  });
  defBlock(B.DISPENSER, 'Dispenser', {
    solid: true, opaque: true, directional: true, hardness: 3.5, blastResist: 17.5,
    tool: 'pickaxe', minTier: 1, drop: B.DISPENSER, material: 'stone',
    faces: [T.FURNACE_TOP, T.FURNACE_TOP, T.FURNACE_SIDE, T.FURNACE_SIDE, T.DISPENSER_FRONT, T.FURNACE_SIDE]
  });
  defBlock(B.DROPPER, 'Dropper', {
    solid: true, opaque: true, directional: true, hardness: 3.5, blastResist: 17.5,
    tool: 'pickaxe', minTier: 1, drop: B.DROPPER, material: 'stone',
    faces: [T.FURNACE_TOP, T.FURNACE_TOP, T.FURNACE_SIDE, T.FURNACE_SIDE, T.DROPPER_FRONT, T.FURNACE_SIDE]
  });
  defBlock(B.COMPARATOR, 'Redstone Comparator', {
    solid: true, opaque: false, isSlab: true, directional: true, hardness: 0.2,
    drop: B.COMPARATOR, material: 'stone',
    faces: pillarFaces(T.COMPARATOR_TOP, T.COMPARATOR_SIDE, T.STONE)
  });

  var FUEL_TIMES = {};
  FUEL_TIMES[I.BLAZE_ROD] = 120;
  FUEL_TIMES[I.LAVA_BUCKET] = 100;
  FUEL_TIMES[I.COAL] = 80;
  FUEL_TIMES[I.OAK_BOAT] = 20;
  FUEL_TIMES[B.OAK_PLANKS] = 15;
  FUEL_TIMES[B.BIRCH_PLANKS] = 15;
  FUEL_TIMES[B.SPRUCE_PLANKS] = 15;
  FUEL_TIMES[B.OAK_LOG] = 15;
  FUEL_TIMES[B.BIRCH_LOG] = 15;
  FUEL_TIMES[B.SPRUCE_LOG] = 15;
  FUEL_TIMES[B.CRAFTING_TABLE] = 15;
  FUEL_TIMES[B.CHEST] = 15;
  FUEL_TIMES[B.LADDER] = 15;
  FUEL_TIMES[B.OAK_DOOR_CLOSED] = 15;
  FUEL_TIMES[B.OAK_FENCE] = 15;
  FUEL_TIMES[B.OAK_STAIRS] = 15;
  FUEL_TIMES[B.BOOKSHELF] = 15;
  FUEL_TIMES[B.OAK_SLAB] = 8;
  FUEL_TIMES[I.STICK] = 5;
  FUEL_TIMES[B.WOOL] = 5;
  FUEL_TIMES[I.WOOD_PICKAXE] = 10;
  FUEL_TIMES[I.WOOD_AXE] = 10;
  FUEL_TIMES[I.WOOD_SHOVEL] = 10;
  FUEL_TIMES[I.WOOD_SWORD] = 10;
  FUEL_TIMES[I.WOOD_HOE] = 10;
  // Wave 2 Fuel Times
  FUEL_TIMES[B.JUNGLE_PLANKS] = 15;
  FUEL_TIMES[B.ACACIA_PLANKS] = 15;
  FUEL_TIMES[B.CHERRY_PLANKS] = 15;
  FUEL_TIMES[B.JUNGLE_LOG] = 15;
  FUEL_TIMES[B.ACACIA_LOG] = 15;
  FUEL_TIMES[B.CHERRY_LOG] = 15;
  FUEL_TIMES[B.JUKEBOX] = 15;
  FUEL_TIMES[B.NOTE_BLOCK] = 15;
  FUEL_TIMES[B.OAK_TRAPDOOR] = 15;
  FUEL_TIMES[B.OAK_SIGN] = 10;
  FUEL_TIMES[B.BAMBOO] = 2.5;
  FUEL_TIMES[I.FISHING_ROD] = 15;
  FUEL_TIMES[B.WOOL_RED] = 5;
  FUEL_TIMES[B.WOOL_BLUE] = 5;
  FUEL_TIMES[B.WOOL_GREEN] = 5;
  FUEL_TIMES[B.WOOL_YELLOW] = 5;
  FUEL_TIMES[B.WOOL_BLACK] = 5;
  FUEL_TIMES[B.WOOL_PURPLE] = 5;
  FUEL_TIMES[B.WOOL_CYAN] = 5;
  FUEL_TIMES[B.CARPET] = 3.5;
  FUEL_TIMES[B.CARPET_RED] = 3.5;
  FUEL_TIMES[B.CARPET_BLUE] = 3.5;
  FUEL_TIMES[B.CARPET_GREEN] = 3.5;
  FUEL_TIMES[B.CARPET_YELLOW] = 3.5;
  FUEL_TIMES[B.CARPET_BLACK] = 3.5;
  FUEL_TIMES[B.CARPET_PURPLE] = 3.5;
  FUEL_TIMES[B.CARPET_CYAN] = 3.5;

  var SMELT_RECIPES = {};
  SMELT_RECIPES[B.IRON_ORE] = { id: I.IRON_INGOT, count: 1 };
  SMELT_RECIPES[B.GOLD_ORE] = { id: I.GOLD_INGOT, count: 1 };
  SMELT_RECIPES[B.LAPIS_ORE] = { id: I.LAPIS_LAZULI, count: 1 };
  SMELT_RECIPES[B.EMERALD_ORE] = { id: I.EMERALD, count: 1 };
  SMELT_RECIPES[B.SAND] = { id: B.GLASS, count: 1 };
  SMELT_RECIPES[B.RED_SAND] = { id: B.GLASS, count: 1 };
  SMELT_RECIPES[B.COBBLESTONE] = { id: B.STONE, count: 1 };
  SMELT_RECIPES[B.CLAY] = { id: I.BRICK_ITEM, count: 1 };
  SMELT_RECIPES[I.RAW_PORK] = { id: I.COOKED_PORK, count: 1 };
  SMELT_RECIPES[I.RAW_BEEF] = { id: I.COOKED_BEEF, count: 1 };
  SMELT_RECIPES[I.RAW_CHICKEN] = { id: I.COOKED_CHICKEN, count: 1 };
  SMELT_RECIPES[I.RAW_MUTTON] = { id: I.COOKED_MUTTON, count: 1 };
  SMELT_RECIPES[I.RAW_RABBIT] = { id: I.COOKED_RABBIT, count: 1 };
  SMELT_RECIPES[I.RAW_COD] = { id: I.COOKED_COD, count: 1 };
  SMELT_RECIPES[I.RAW_SALMON] = { id: I.COOKED_SALMON, count: 1 };
  SMELT_RECIPES[B.CACTUS] = { id: I.DYE_GREEN, count: 1 };
  SMELT_RECIPES[B.NETHERRACK] = { id: B.NETHER_BRICK, count: 1 };
  SMELT_RECIPES[B.OAK_LOG] = { id: I.COAL, count: 1 };
  SMELT_RECIPES[B.BIRCH_LOG] = { id: I.COAL, count: 1 };
  SMELT_RECIPES[B.SPRUCE_LOG] = { id: I.COAL, count: 1 };
  SMELT_RECIPES[B.JUNGLE_LOG] = { id: I.COAL, count: 1 };
  SMELT_RECIPES[B.ACACIA_LOG] = { id: I.COAL, count: 1 };
  SMELT_RECIPES[B.CHERRY_LOG] = { id: I.COAL, count: 1 };
  // v4 Smelting Recipes
  SMELT_RECIPES[B.DEEPSLATE_DIAMOND_ORE] = { id: I.DIAMOND, count: 1 };
  SMELT_RECIPES[B.DEEPSLATE_EMERALD_ORE] = { id: I.EMERALD, count: 1 };
  SMELT_RECIPES[B.BASALT] = { id: B.SMOOTH_BASALT, count: 1 };
  SMELT_RECIPES[B.SOUL_SAND] = { id: I.NETHER_QUARTZ, count: 1 };

  var ITEM_DEFS = {};

  function defItem(id, name, opts) {
    var o = opts || {};
    var maxStack = o.maxStack !== undefined ? o.maxStack : (o.stackSize !== undefined ? o.stackSize : 64);
    var sat = o.saturation !== undefined ? o.saturation : (o.sat !== undefined ? o.sat : 0);
    var toolType = o.toolType || o.tool || null;
    var toolTier = o.toolTier !== undefined ? o.toolTier : (o.tier || 0);
    ITEM_DEFS[id] = {
      id: id,
      name: name,
      isBlock: !!o.isBlock,
      maxStack: maxStack,
      stackSize: maxStack,
      toolType: toolType,
      toolTier: toolTier,
      mineSpeed: o.mineSpeed !== undefined ? o.mineSpeed : 1,
      damage: o.damage !== undefined ? o.damage : 1,
      durability: o.durability || 0,
      armorSlot: o.armorSlot !== undefined ? o.armorSlot : -1,
      defense: o.defense || 0,
      food: o.food || 0,
      saturation: sat,
      sat: sat,
      golden: !!o.golden,
      boat: !!o.boat,
      isRotten: !!o.isRotten,
      drinkable: !!o.drinkable,
      potion: o.potion || null,
      duration: o.duration || 0,
      amp: o.amp || 0,
      potionColor: o.potionColor || null,
      clearsEffects: !!o.clearsEffects,
      glint: !!o.glint,
      minecart: !!o.minecart,
      elytra: !!o.elytra,
      enchantedBook: !!o.enchantedBook,
      disc: o.disc || null,
      discTitle: o.discTitle || null,
      discColor: o.discColor || null,
      dye: o.dye || null,
      boneMeal: !!o.boneMeal,
      placeBlock: o.placeBlock || 0,
      fuelTime: o.fuelTime !== undefined ? o.fuelTime : (FUEL_TIMES[id] || 0)
    };
  }

  for (var bid = 1; bid < BLOCK_DEFS.length; bid++) {
    if (!BLOCK_DEFS[bid]) continue;
    defItem(bid, BLOCK_DEFS[bid].name, { isBlock: true, maxStack: 64 });
  }

  defItem(I.STICK, 'Stick');
  defItem(I.COAL, 'Coal');
  defItem(I.IRON_INGOT, 'Iron Ingot');
  defItem(I.GOLD_INGOT, 'Gold Ingot');
  defItem(I.DIAMOND, 'Diamond');
  defItem(I.REDSTONE, 'Redstone Dust', { placeBlock: B.REDSTONE_WIRE });
  defItem(I.BRICK_ITEM, 'Brick');

  defItem(I.WOOD_PICKAXE, 'Wooden Pickaxe', {
    maxStack: 1, toolType: 'pickaxe', toolTier: 1, mineSpeed: 2.0, damage: 2, durability: 59
  });
  defItem(I.STONE_PICKAXE, 'Stone Pickaxe', {
    maxStack: 1, toolType: 'pickaxe', toolTier: 2, mineSpeed: 4.0, damage: 3, durability: 131
  });
  defItem(I.IRON_PICKAXE, 'Iron Pickaxe', {
    maxStack: 1, toolType: 'pickaxe', toolTier: 3, mineSpeed: 6.0, damage: 4, durability: 250
  });
  defItem(I.DIAMOND_PICKAXE, 'Diamond Pickaxe', {
    maxStack: 1, toolType: 'pickaxe', toolTier: 4, mineSpeed: 8.0, damage: 5, durability: 1561
  });

  defItem(I.WOOD_AXE, 'Wooden Axe', {
    maxStack: 1, toolType: 'axe', toolTier: 1, mineSpeed: 2.0, damage: 4, durability: 59
  });
  defItem(I.STONE_AXE, 'Stone Axe', {
    maxStack: 1, toolType: 'axe', toolTier: 2, mineSpeed: 4.0, damage: 5, durability: 131
  });
  defItem(I.IRON_AXE, 'Iron Axe', {
    maxStack: 1, toolType: 'axe', toolTier: 3, mineSpeed: 6.0, damage: 6, durability: 250
  });
  defItem(I.DIAMOND_AXE, 'Diamond Axe', {
    maxStack: 1, toolType: 'axe', toolTier: 4, mineSpeed: 8.0, damage: 7, durability: 1561
  });

  defItem(I.WOOD_SHOVEL, 'Wooden Shovel', {
    maxStack: 1, toolType: 'shovel', toolTier: 1, mineSpeed: 2.0, damage: 2, durability: 59
  });
  defItem(I.STONE_SHOVEL, 'Stone Shovel', {
    maxStack: 1, toolType: 'shovel', toolTier: 2, mineSpeed: 4.0, damage: 2.5, durability: 131
  });
  defItem(I.IRON_SHOVEL, 'Iron Shovel', {
    maxStack: 1, toolType: 'shovel', toolTier: 3, mineSpeed: 6.0, damage: 3.5, durability: 250
  });
  defItem(I.DIAMOND_SHOVEL, 'Diamond Shovel', {
    maxStack: 1, toolType: 'shovel', toolTier: 4, mineSpeed: 8.0, damage: 4.5, durability: 1561
  });

  defItem(I.WOOD_SWORD, 'Wooden Sword', {
    maxStack: 1, toolType: 'sword', toolTier: 1, mineSpeed: 1.5, damage: 4, durability: 59
  });
  defItem(I.STONE_SWORD, 'Stone Sword', {
    maxStack: 1, toolType: 'sword', toolTier: 2, mineSpeed: 1.5, damage: 5, durability: 131
  });
  defItem(I.IRON_SWORD, 'Iron Sword', {
    maxStack: 1, toolType: 'sword', toolTier: 3, mineSpeed: 1.5, damage: 6, durability: 250
  });
  defItem(I.DIAMOND_SWORD, 'Diamond Sword', {
    maxStack: 1, toolType: 'sword', toolTier: 4, mineSpeed: 1.5, damage: 7, durability: 1561
  });

  defItem(I.RAW_PORK, 'Raw Porkchop', { food: 3, saturation: 1.8 });
  defItem(I.COOKED_PORK, 'Cooked Porkchop', { food: 8, saturation: 12.8 });
  defItem(I.RAW_BEEF, 'Raw Beef', { food: 3, saturation: 1.8 });
  defItem(I.COOKED_BEEF, 'Steak', { food: 8, saturation: 12.8 });
  defItem(I.APPLE, 'Apple', { food: 4, saturation: 2.4 });
  defItem(I.BREAD, 'Bread', { food: 5, saturation: 6.0 });

  defItem(I.BOW, 'Bow', { maxStack: 1, durability: 384, toolType: 'bow' });
  defItem(I.ARROW, 'Arrow', { maxStack: 64 });
  defItem(I.FLINT_AND_STEEL, 'Flint and Steel', { maxStack: 1, durability: 64, toolType: 'flint' });
  defItem(I.BUCKET, 'Bucket', { maxStack: 16 });
  defItem(I.WATER_BUCKET, 'Water Bucket', { maxStack: 1 });
  defItem(I.LAVA_BUCKET, 'Lava Bucket', { maxStack: 1, fuelTime: 100 });

  defItem(I.LEATHER_HELMET, 'Leather Cap', { maxStack: 1, armorSlot: 0, defense: 1, durability: 55 });
  defItem(I.LEATHER_CHESTPLATE, 'Leather Tunic', { maxStack: 1, armorSlot: 1, defense: 3, durability: 80 });
  defItem(I.LEATHER_LEGGINGS, 'Leather Pants', { maxStack: 1, armorSlot: 2, defense: 2, durability: 75 });
  defItem(I.LEATHER_BOOTS, 'Leather Boots', { maxStack: 1, armorSlot: 3, defense: 1, durability: 65 });

  defItem(I.IRON_HELMET, 'Iron Helmet', { maxStack: 1, armorSlot: 0, defense: 2, durability: 165 });
  defItem(I.IRON_CHESTPLATE, 'Iron Chestplate', { maxStack: 1, armorSlot: 1, defense: 6, durability: 240 });
  defItem(I.IRON_LEGGINGS, 'Iron Leggings', { maxStack: 1, armorSlot: 2, defense: 5, durability: 225 });
  defItem(I.IRON_BOOTS, 'Iron Boots', { maxStack: 1, armorSlot: 3, defense: 2, durability: 195 });

  defItem(I.DIAMOND_HELMET, 'Diamond Helmet', { maxStack: 1, armorSlot: 0, defense: 3, durability: 363 });
  defItem(I.DIAMOND_CHESTPLATE, 'Diamond Chestplate', { maxStack: 1, armorSlot: 1, defense: 8, durability: 528 });
  defItem(I.DIAMOND_LEGGINGS, 'Diamond Leggings', { maxStack: 1, armorSlot: 2, defense: 6, durability: 495 });
  defItem(I.DIAMOND_BOOTS, 'Diamond Boots', { maxStack: 1, armorSlot: 3, defense: 3, durability: 429 });

  defItem(I.LEATHER, 'Leather', { maxStack: 64 });
  defItem(I.BONE, 'Bone', { maxStack: 64 });

  // --- v3 Items 156..188 ---
  defItem(I.RAW_CHICKEN, 'Raw Chicken', { food: 2, saturation: 1.2 });
  defItem(I.COOKED_CHICKEN, 'Cooked Chicken', { food: 6, saturation: 7.2 });
  defItem(I.FEATHER, 'Feather', { maxStack: 64 });
  defItem(I.RAW_MUTTON, 'Raw Mutton', { food: 2, saturation: 1.2 });
  defItem(I.COOKED_MUTTON, 'Cooked Mutton', { food: 6, saturation: 9.6 });
  defItem(I.RAW_RABBIT, 'Raw Rabbit', { food: 3, saturation: 1.8 });
  defItem(I.COOKED_RABBIT, 'Cooked Rabbit', { food: 5, saturation: 6.0 });
  defItem(I.ROTTEN_FLESH, 'Rotten Flesh', { food: 4, saturation: 0.8, isRotten: true });
  defItem(I.STRING, 'String', { maxStack: 64 });
  defItem(I.GUNPOWDER, 'Gunpowder', { maxStack: 64 });
  defItem(I.ENDER_PEARL, 'Ender Pearl', { maxStack: 16 });
  defItem(I.SLIMEBALL, 'Slimeball', { maxStack: 64 });
  defItem(I.BLAZE_ROD, 'Blaze Rod', { maxStack: 64, fuelTime: 120 });
  defItem(I.BLAZE_POWDER, 'Blaze Powder', { maxStack: 64 });
  defItem(I.EYE_OF_ENDER, 'Eye of Ender', { maxStack: 64 });
  defItem(I.GHAST_TEAR, 'Ghast Tear', { maxStack: 64 });
  defItem(I.MAGMA_CREAM, 'Magma Cream', { maxStack: 64 });
  defItem(I.INK_SAC, 'Ink Sac', { maxStack: 64 });
  defItem(I.LAPIS_LAZULI, 'Lapis Lazuli', { maxStack: 64 });
  defItem(I.EMERALD, 'Emerald', { maxStack: 64 });
  defItem(I.WHEAT_SEEDS, 'Wheat Seeds', { maxStack: 64, placeBlock: B.WHEAT });
  defItem(I.WHEAT_ITEM, 'Wheat', { maxStack: 64 });
  defItem(I.CARROT, 'Carrot', { food: 3, saturation: 3.6 });
  defItem(I.GOLDEN_APPLE, 'Golden Apple', { food: 4, saturation: 9.6, golden: true });
  defItem(I.GOLD_SWORD, 'Golden Sword', {
    maxStack: 1, toolType: 'sword', toolTier: 2, mineSpeed: 1.5, damage: 5, durability: 64
  });
  defItem(I.WOOD_HOE, 'Wooden Hoe', {
    maxStack: 1, toolType: 'hoe', toolTier: 1, mineSpeed: 2.0, damage: 1, durability: 59
  });
  defItem(I.STONE_HOE, 'Stone Hoe', {
    maxStack: 1, toolType: 'hoe', toolTier: 2, mineSpeed: 4.0, damage: 1, durability: 131
  });
  defItem(I.IRON_HOE, 'Iron Hoe', {
    maxStack: 1, toolType: 'hoe', toolTier: 3, mineSpeed: 6.0, damage: 1, durability: 250
  });
  defItem(I.DIAMOND_HOE, 'Diamond Hoe', {
    maxStack: 1, toolType: 'hoe', toolTier: 4, mineSpeed: 8.0, damage: 1, durability: 1561
  });
  defItem(I.SHIELD, 'Shield', {
    maxStack: 1, toolType: 'shield', toolTier: 2, durability: 336
  });
  defItem(I.OAK_BOAT, 'Oak Boat', {
    maxStack: 1, boat: true, fuelTime: 20
  });

  // --- Wave 2 Items (300..347) ---
  defItem(I.NETHER_WART_ITEM, 'Nether Wart', { maxStack: 64, placeBlock: B.NETHER_WART });
  defItem(I.WITHER_SKELETON_SKULL, 'Wither Skeleton Skull', { maxStack: 64, placeBlock: B.WITHER_SKULL_BLOCK });
  defItem(I.MELON_SLICE, 'Melon Slice', { food: 2, saturation: 1.2 });
  defItem(I.GLISTERING_MELON, 'Glistering Melon Slice', { maxStack: 64 });
  defItem(I.SUGAR, 'Sugar', { maxStack: 64 });
  defItem(I.GOLDEN_CARROT, 'Golden Carrot', { food: 6, saturation: 14.4 });
  defItem(I.SPIDER_EYE, 'Spider Eye', { food: 2, saturation: 3.2 });
  defItem(I.FERMENTED_SPIDER_EYE, 'Fermented Spider Eye', { maxStack: 64 });
  defItem(I.GLASS_BOTTLE, 'Glass Bottle', { maxStack: 64 });
  defItem(I.WATER_BOTTLE, 'Water Bottle', { maxStack: 1, drinkable: true });
  defItem(I.POTION_AWKWARD, 'Awkward Potion', {
    maxStack: 1, drinkable: true, potion: 'awkward', potionColor: '#385dc6'
  });
  defItem(I.POTION_SWIFTNESS, 'Potion of Swiftness', {
    maxStack: 1, drinkable: true, potion: 'speed', duration: 180, amp: 1, potionColor: '#7cafc6'
  });
  defItem(I.POTION_HEALING, 'Potion of Healing', {
    maxStack: 1, drinkable: true, potion: 'instant_health', amp: 1, potionColor: '#f82423'
  });
  defItem(I.POTION_STRENGTH, 'Potion of Strength', {
    maxStack: 1, drinkable: true, potion: 'strength', duration: 180, amp: 1, potionColor: '#932423'
  });
  defItem(I.POTION_FIRE_RES, 'Potion of Fire Resistance', {
    maxStack: 1, drinkable: true, potion: 'fire_resistance', duration: 180, amp: 1, potionColor: '#e49a3a'
  });
  defItem(I.POTION_NIGHT_VISION, 'Potion of Night Vision', {
    maxStack: 1, drinkable: true, potion: 'night_vision', duration: 180, amp: 1, potionColor: '#1f1fa1'
  });
  defItem(I.POTION_INVISIBILITY, 'Potion of Invisibility', {
    maxStack: 1, drinkable: true, potion: 'invisibility', duration: 180, amp: 1, potionColor: '#7f8392'
  });
  defItem(I.POTION_HARMING, 'Potion of Harming', {
    maxStack: 1, drinkable: true, potion: 'instant_damage', amp: 1, potionColor: '#430a09'
  });
  defItem(I.POTION_REGEN, 'Potion of Regeneration', {
    maxStack: 1, drinkable: true, potion: 'regeneration', duration: 45, amp: 1, potionColor: '#cd5cab'
  });
  defItem(I.MILK_BUCKET, 'Milk Bucket', { maxStack: 1, drinkable: true, clearsEffects: true });
  defItem(I.NETHER_STAR, 'Nether Star', { maxStack: 64, glint: true });
  defItem(I.MINECART, 'Minecart', { maxStack: 1, minecart: true });
  defItem(I.ELYTRA, 'Elytra', {
    maxStack: 1, armorSlot: 1, elytra: true, durability: 432, defense: 2
  });
  defItem(I.FIREWORK_ROCKET, 'Firework Rocket', { maxStack: 64 });
  defItem(I.PAPER, 'Paper', { maxStack: 64 });
  defItem(I.BOOK, 'Book', { maxStack: 64 });
  defItem(I.ENCHANTED_BOOK, 'Enchanted Book', { maxStack: 1, glint: true, enchantedBook: true });
  defItem(I.FISHING_ROD, 'Fishing Rod', {
    maxStack: 1, toolType: 'fishing_rod', durability: 64, fuelTime: 15
  });
  defItem(I.RAW_COD, 'Raw Cod', { food: 2, saturation: 0.4 });
  defItem(I.COOKED_COD, 'Cooked Cod', { food: 5, saturation: 6.0 });
  defItem(I.RAW_SALMON, 'Raw Salmon', { food: 2, saturation: 0.4 });
  defItem(I.COOKED_SALMON, 'Cooked Salmon', { food: 6, saturation: 9.6 });
  defItem(I.SADDLE, 'Saddle', { maxStack: 1 });
  defItem(I.NAME_TAG, 'Name Tag', { maxStack: 64 });
  defItem(I.DYE_RED, 'Red Dye', { maxStack: 64, dye: 'red' });
  defItem(I.DYE_YELLOW, 'Yellow Dye', { maxStack: 64, dye: 'yellow' });
  defItem(I.DYE_BLUE, 'Blue Dye', { maxStack: 64, dye: 'blue' });
  defItem(I.DYE_GREEN, 'Green Dye', { maxStack: 64, dye: 'green' });
  defItem(I.DYE_BLACK, 'Black Dye', { maxStack: 64, dye: 'black' });
  defItem(I.DYE_WHITE, 'White Dye (Bone Meal)', { maxStack: 64, dye: 'white', boneMeal: true });
  defItem(I.DYE_PURPLE, 'Purple Dye', { maxStack: 64, dye: 'purple' });
  defItem(I.DYE_CYAN, 'Cyan Dye', { maxStack: 64, dye: 'cyan' });
  defItem(I.DISC_CAT, 'Music Disc (Cat)', {
    maxStack: 1, disc: 'cat', discTitle: 'OpenVoxel - Cat', discColor: '#4be055'
  });
  defItem(I.DISC_BLOCKS, 'Music Disc (Blocks)', {
    maxStack: 1, disc: 'blocks', discTitle: 'OpenVoxel - Blocks', discColor: '#f08238'
  });
  defItem(I.DISC_CHIRP, 'Music Disc (Chirp)', {
    maxStack: 1, disc: 'chirp', discTitle: 'OpenVoxel - Chirp', discColor: '#d93232'
  });
  defItem(I.DISC_MALL, 'Music Disc (Mall)', {
    maxStack: 1, disc: 'mall', discTitle: 'OpenVoxel - Mall', discColor: '#9c52e0'
  });
  defItem(I.DISC_PIGSTEP, 'Music Disc (Pigstep)', {
    maxStack: 1, disc: 'pigstep', discTitle: 'OpenVoxel - Pigstep', discColor: '#f5b82e'
  });
  defItem(I.DISC_MELLOHI, 'Music Disc (Mellohi)', {
    maxStack: 1, disc: 'mellohi', discTitle: 'OpenVoxel - Mellohi', discColor: '#e878c8'
  });
  // v4 Deep Caves, Geodes, Deep Dark & Redstone Materials
  defItem(I.GLOW_BERRIES, 'Glow Berries', {
    food: 2, saturation: 0.4, placeBlock: B.GLOW_BERRIES_VINE
  });
  defItem(I.AMETHYST_SHARD, 'Amethyst Shard', {});
  defItem(I.ECHO_SHARD, 'Echo Shard', {});
  defItem(I.NETHER_QUARTZ, 'Nether Quartz', {});

  var TAGS = {
    PLANKS: [
      B.OAK_PLANKS, B.BIRCH_PLANKS, B.SPRUCE_PLANKS,
      B.JUNGLE_PLANKS, B.ACACIA_PLANKS, B.CHERRY_PLANKS,
      B.CRIMSON_PLANKS, B.WARPED_PLANKS
    ],
    LOGS: [
      B.OAK_LOG, B.BIRCH_LOG, B.SPRUCE_LOG,
      B.JUNGLE_LOG, B.ACACIA_LOG, B.CHERRY_LOG,
      B.CRIMSON_STEM, B.WARPED_STEM
    ],
    LEAVES: [
      B.OAK_LEAVES, B.BIRCH_LEAVES, B.SPRUCE_LEAVES,
      B.JUNGLE_LEAVES, B.ACACIA_LEAVES, B.CHERRY_LEAVES
    ],
    ORES: [
      B.COAL_ORE, B.IRON_ORE, B.GOLD_ORE, B.DIAMOND_ORE, B.REDSTONE_ORE, B.LAPIS_ORE, B.EMERALD_ORE,
      B.DEEPSLATE_DIAMOND_ORE, B.DEEPSLATE_EMERALD_ORE
    ],
    FLOWERS: [B.POPPY, B.DANDELION],
    STAIRS: [B.OAK_STAIRS, B.COBBLE_STAIRS],
    WOOL: [
      B.WOOL, B.WOOL_RED, B.WOOL_BLUE, B.WOOL_GREEN,
      B.WOOL_YELLOW, B.WOOL_BLACK, B.WOOL_PURPLE, B.WOOL_CYAN
    ],
    CONCRETE: [
      B.CONCRETE_WHITE, B.CONCRETE_RED, B.CONCRETE_BLUE, B.CONCRETE_GREEN,
      B.CONCRETE_YELLOW, B.CONCRETE_BLACK, B.CONCRETE_PURPLE, B.CONCRETE_CYAN
    ],
    CARPETS: [
      B.CARPET, B.CARPET_RED, B.CARPET_BLUE, B.CARPET_GREEN,
      B.CARPET_YELLOW, B.CARPET_BLACK, B.CARPET_PURPLE, B.CARPET_CYAN
    ],
    DYES: [
      I.DYE_RED, I.DYE_YELLOW, I.DYE_BLUE, I.DYE_GREEN,
      I.DYE_BLACK, I.DYE_WHITE, I.DYE_PURPLE, I.DYE_CYAN
    ],
    DISCS: [
      I.DISC_CAT, I.DISC_BLOCKS, I.DISC_CHIRP,
      I.DISC_MALL, I.DISC_PIGSTEP, I.DISC_MELLOHI
    ],
    POTIONS: [
      I.POTION_AWKWARD, I.POTION_SWIFTNESS, I.POTION_HEALING,
      I.POTION_STRENGTH, I.POTION_FIRE_RES, I.POTION_NIGHT_VISION,
      I.POTION_INVISIBILITY, I.POTION_HARMING, I.POTION_REGEN
    ]
  };

  var ANY_PLANKS = TAGS.PLANKS;
  var ANY_LOGS = TAGS.LOGS;
  var ANY_WOOL = TAGS.WOOL;
  var ANY_SAND = [B.SAND, B.RED_SAND];

  var RECIPES = [
    // --- 2x2 Shapeless & Shaped Recipes (needsTable: false) ---
    {
      id: 'oak_planks',
      ingredients: [B.OAK_LOG],
      result: { id: B.OAK_PLANKS, count: 4 },
      needsTable: false
    },
    {
      id: 'birch_planks',
      ingredients: [B.BIRCH_LOG],
      result: { id: B.BIRCH_PLANKS, count: 4 },
      needsTable: false
    },
    {
      id: 'spruce_planks',
      ingredients: [B.SPRUCE_LOG],
      result: { id: B.SPRUCE_PLANKS, count: 4 },
      needsTable: false
    },
    {
      id: 'sticks',
      pattern: ['P', 'P'],
      key: { P: ANY_PLANKS },
      result: { id: I.STICK, count: 4 },
      needsTable: false
    },
    {
      id: 'crafting_table',
      pattern: ['PP', 'PP'],
      key: { P: ANY_PLANKS },
      result: { id: B.CRAFTING_TABLE, count: 1 },
      needsTable: false
    },
    {
      id: 'torch',
      pattern: ['C', 'S'],
      key: { C: I.COAL, S: I.STICK },
      result: { id: B.TORCH, count: 4 },
      needsTable: false
    },
    {
      id: 'redstone_torch',
      pattern: ['R', 'S'],
      key: { R: I.REDSTONE, S: I.STICK },
      result: { id: B.REDSTONE_TORCH, count: 1 },
      needsTable: false
    },
    {
      id: 'lever',
      pattern: ['S', 'C'],
      key: { S: I.STICK, C: B.COBBLESTONE },
      result: { id: B.LEVER, count: 1 },
      needsTable: false
    },
    {
      id: 'stone_button',
      ingredients: [B.STONE],
      result: { id: B.STONE_BUTTON, count: 1 },
      needsTable: false
    },
    {
      id: 'pressure_plate',
      pattern: ['SS'],
      key: { S: [B.STONE, B.COBBLESTONE].concat(ANY_PLANKS) },
      result: { id: B.PRESSURE_PLATE, count: 1 },
      needsTable: false
    },
    {
      id: 'blaze_powder',
      ingredients: [I.BLAZE_ROD],
      result: { id: I.BLAZE_POWDER, count: 2 },
      needsTable: false
    },
    {
      id: 'eye_of_ender',
      ingredients: [I.ENDER_PEARL, I.BLAZE_POWDER],
      result: { id: I.EYE_OF_ENDER, count: 1 },
      needsTable: false
    },
    {
      id: 'sandstone',
      pattern: ['SS', 'SS'],
      key: { S: B.SAND },
      result: { id: B.SANDSTONE, count: 1 },
      needsTable: false
    },
    {
      id: 'sand_from_sandstone',
      ingredients: [B.SANDSTONE],
      result: { id: B.SAND, count: 4 },
      needsTable: false
    },
    {
      id: 'bricks',
      pattern: ['BB', 'BB'],
      key: { B: I.BRICK_ITEM },
      result: { id: B.BRICKS, count: 1 },
      needsTable: false
    },
    {
      id: 'wool',
      pattern: ['SS', 'SS'],
      key: { S: [I.STRING, B.SUGAR_CANE] },
      result: { id: B.WOOL, count: 1 },
      needsTable: false
    },
    {
      id: 'ice_from_snow',
      pattern: ['SS', 'SS'],
      key: { S: B.SNOW },
      result: { id: B.ICE, count: 1 },
      needsTable: false
    },
    {
      id: 'snow_from_ice',
      ingredients: [B.ICE],
      result: { id: B.SNOW, count: 4 },
      needsTable: false
    },
    {
      id: 'clay_mix',
      pattern: ['DS', 'SD'],
      key: { D: B.DIRT, S: B.SAND },
      result: { id: B.CLAY, count: 2 },
      needsTable: false
    },
    {
      id: 'dirt_mix',
      pattern: ['GS', 'SG'],
      key: { G: B.GRAVEL, S: B.SAND },
      result: { id: B.DIRT, count: 4 },
      needsTable: false
    },
    {
      id: 'gravel_crush',
      pattern: ['CC'],
      key: { C: B.COBBLESTONE },
      result: { id: B.GRAVEL, count: 2 },
      needsTable: false
    },
    {
      id: 'grass_block',
      ingredients: [B.DIRT, B.TALL_GRASS],
      result: { id: B.GRASS, count: 1 },
      needsTable: false
    },
    {
      id: 'flint_and_steel',
      ingredients: [I.IRON_INGOT, B.GRAVEL],
      result: { id: I.FLINT_AND_STEEL, count: 1 },
      needsTable: false
    },

    // --- 3x3 Utility & Building Recipes (needsTable: true) ---
    {
      id: 'furnace',
      pattern: ['CCC', 'C C', 'CCC'],
      key: { C: B.COBBLESTONE },
      result: { id: B.FURNACE, count: 1 },
      needsTable: true
    },
    {
      id: 'chest',
      pattern: ['PPP', 'P P', 'PPP'],
      key: { P: ANY_PLANKS },
      result: { id: B.CHEST, count: 1 },
      needsTable: true
    },
    {
      id: 'bookshelf',
      pattern: ['PPP', 'LLL', 'PPP'],
      key: { P: ANY_PLANKS, L: [I.BOOK, I.LEATHER, B.SUGAR_CANE] },
      result: { id: B.BOOKSHELF, count: 1 },
      needsTable: true
    },
    {
      id: 'enchanting_table',
      pattern: [' B ', 'DOD', 'OOO'],
      key: { B: [I.BOOK, B.BOOKSHELF, I.LEATHER], D: I.DIAMOND, O: B.OBSIDIAN },
      result: { id: B.ENCHANTING_TABLE, count: 1 },
      needsTable: true
    },
    {
      id: 'redstone_lamp',
      pattern: [' R ', 'RGR', ' R '],
      key: { R: I.REDSTONE, G: B.GLOWSTONE },
      result: { id: B.REDSTONE_LAMP, count: 1 },
      needsTable: true
    },
    {
      id: 'ladder',
      pattern: ['S S', 'SSS', 'S S'],
      key: { S: I.STICK },
      result: { id: B.LADDER, count: 3 },
      needsTable: true
    },
    {
      id: 'tnt',
      pattern: ['CSC', 'SCS', 'CSC'],
      key: { C: [I.GUNPOWDER, I.COAL, I.REDSTONE], S: B.SAND },
      result: { id: B.TNT, count: 1 },
      needsTable: true
    },
    {
      id: 'bread',
      pattern: ['WWW'],
      key: { W: [I.WHEAT_ITEM, B.TALL_GRASS] },
      result: { id: I.BREAD, count: 1 },
      needsTable: true
    },
    {
      id: 'golden_apple',
      pattern: ['GGG', 'GAG', 'GGG'],
      key: { G: I.GOLD_INGOT, A: I.APPLE },
      result: { id: I.GOLDEN_APPLE, count: 1 },
      needsTable: true
    },
    {
      id: 'shield',
      pattern: ['PIP', 'PPP', ' P '],
      key: { P: ANY_PLANKS, I: I.IRON_INGOT },
      result: { id: I.SHIELD, count: 1 },
      needsTable: true
    },
    {
      id: 'oak_boat',
      pattern: ['P P', 'PPP'],
      key: { P: ANY_PLANKS },
      result: { id: I.OAK_BOAT, count: 1 },
      needsTable: true
    },

    // --- Stairs (left- and right-handed patterns) ---
    {
      id: 'oak_stairs',
      pattern: ['P  ', 'PP ', 'PPP'],
      key: { P: ANY_PLANKS },
      result: { id: B.OAK_STAIRS, count: 4 },
      needsTable: true
    },
    {
      id: 'oak_stairs_mirror',
      pattern: ['  P', ' PP', 'PPP'],
      key: { P: ANY_PLANKS },
      result: { id: B.OAK_STAIRS, count: 4 },
      needsTable: true
    },
    {
      id: 'cobble_stairs',
      pattern: ['C  ', 'CC ', 'CCC'],
      key: { C: B.COBBLESTONE },
      result: { id: B.COBBLE_STAIRS, count: 4 },
      needsTable: true
    },
    {
      id: 'cobble_stairs_mirror',
      pattern: ['  C', ' CC', 'CCC'],
      key: { C: B.COBBLESTONE },
      result: { id: B.COBBLE_STAIRS, count: 4 },
      needsTable: true
    },

    // --- Pickaxes (needsTable: true) ---
    {
      id: 'wood_pickaxe',
      pattern: ['MMM', ' S ', ' S '],
      key: { M: ANY_PLANKS, S: I.STICK },
      result: { id: I.WOOD_PICKAXE, count: 1 },
      needsTable: true
    },
    {
      id: 'stone_pickaxe',
      pattern: ['MMM', ' S ', ' S '],
      key: { M: B.COBBLESTONE, S: I.STICK },
      result: { id: I.STONE_PICKAXE, count: 1 },
      needsTable: true
    },
    {
      id: 'iron_pickaxe',
      pattern: ['MMM', ' S ', ' S '],
      key: { M: I.IRON_INGOT, S: I.STICK },
      result: { id: I.IRON_PICKAXE, count: 1 },
      needsTable: true
    },
    {
      id: 'diamond_pickaxe',
      pattern: ['MMM', ' S ', ' S '],
      key: { M: I.DIAMOND, S: I.STICK },
      result: { id: I.DIAMOND_PICKAXE, count: 1 },
      needsTable: true
    },

    // --- Axes (left- and right-handed patterns, needsTable: true) ---
    {
      id: 'wood_axe',
      pattern: ['MM', 'MS', ' S'],
      key: { M: ANY_PLANKS, S: I.STICK },
      result: { id: I.WOOD_AXE, count: 1 },
      needsTable: true
    },
    {
      id: 'wood_axe_mirror',
      pattern: ['MM', 'SM', 'S '],
      key: { M: ANY_PLANKS, S: I.STICK },
      result: { id: I.WOOD_AXE, count: 1 },
      needsTable: true
    },
    {
      id: 'stone_axe',
      pattern: ['MM', 'MS', ' S'],
      key: { M: B.COBBLESTONE, S: I.STICK },
      result: { id: I.STONE_AXE, count: 1 },
      needsTable: true
    },
    {
      id: 'stone_axe_mirror',
      pattern: ['MM', 'SM', 'S '],
      key: { M: B.COBBLESTONE, S: I.STICK },
      result: { id: I.STONE_AXE, count: 1 },
      needsTable: true
    },
    {
      id: 'iron_axe',
      pattern: ['MM', 'MS', ' S'],
      key: { M: I.IRON_INGOT, S: I.STICK },
      result: { id: I.IRON_AXE, count: 1 },
      needsTable: true
    },
    {
      id: 'iron_axe_mirror',
      pattern: ['MM', 'SM', 'S '],
      key: { M: I.IRON_INGOT, S: I.STICK },
      result: { id: I.IRON_AXE, count: 1 },
      needsTable: true
    },
    {
      id: 'diamond_axe',
      pattern: ['MM', 'MS', ' S'],
      key: { M: I.DIAMOND, S: I.STICK },
      result: { id: I.DIAMOND_AXE, count: 1 },
      needsTable: true
    },
    {
      id: 'diamond_axe_mirror',
      pattern: ['MM', 'SM', 'S '],
      key: { M: I.DIAMOND, S: I.STICK },
      result: { id: I.DIAMOND_AXE, count: 1 },
      needsTable: true
    },

    // --- Shovels (needsTable: true) ---
    {
      id: 'wood_shovel',
      pattern: ['M', 'S', 'S'],
      key: { M: ANY_PLANKS, S: I.STICK },
      result: { id: I.WOOD_SHOVEL, count: 1 },
      needsTable: true
    },
    {
      id: 'stone_shovel',
      pattern: ['M', 'S', 'S'],
      key: { M: B.COBBLESTONE, S: I.STICK },
      result: { id: I.STONE_SHOVEL, count: 1 },
      needsTable: true
    },
    {
      id: 'iron_shovel',
      pattern: ['M', 'S', 'S'],
      key: { M: I.IRON_INGOT, S: I.STICK },
      result: { id: I.IRON_SHOVEL, count: 1 },
      needsTable: true
    },
    {
      id: 'diamond_shovel',
      pattern: ['M', 'S', 'S'],
      key: { M: I.DIAMOND, S: I.STICK },
      result: { id: I.DIAMOND_SHOVEL, count: 1 },
      needsTable: true
    },

    // --- Hoes (left- and right-handed patterns, needsTable: true) ---
    {
      id: 'wood_hoe',
      pattern: ['MM', ' S', ' S'],
      key: { M: ANY_PLANKS, S: I.STICK },
      result: { id: I.WOOD_HOE, count: 1 },
      needsTable: true
    },
    {
      id: 'wood_hoe_mirror',
      pattern: ['MM', 'S ', 'S '],
      key: { M: ANY_PLANKS, S: I.STICK },
      result: { id: I.WOOD_HOE, count: 1 },
      needsTable: true
    },
    {
      id: 'stone_hoe',
      pattern: ['MM', ' S', ' S'],
      key: { M: B.COBBLESTONE, S: I.STICK },
      result: { id: I.STONE_HOE, count: 1 },
      needsTable: true
    },
    {
      id: 'stone_hoe_mirror',
      pattern: ['MM', 'S ', 'S '],
      key: { M: B.COBBLESTONE, S: I.STICK },
      result: { id: I.STONE_HOE, count: 1 },
      needsTable: true
    },
    {
      id: 'iron_hoe',
      pattern: ['MM', ' S', ' S'],
      key: { M: I.IRON_INGOT, S: I.STICK },
      result: { id: I.IRON_HOE, count: 1 },
      needsTable: true
    },
    {
      id: 'iron_hoe_mirror',
      pattern: ['MM', 'S ', 'S '],
      key: { M: I.IRON_INGOT, S: I.STICK },
      result: { id: I.IRON_HOE, count: 1 },
      needsTable: true
    },
    {
      id: 'diamond_hoe',
      pattern: ['MM', ' S', ' S'],
      key: { M: I.DIAMOND, S: I.STICK },
      result: { id: I.DIAMOND_HOE, count: 1 },
      needsTable: true
    },
    {
      id: 'diamond_hoe_mirror',
      pattern: ['MM', 'S ', 'S '],
      key: { M: I.DIAMOND, S: I.STICK },
      result: { id: I.DIAMOND_HOE, count: 1 },
      needsTable: true
    },

    // --- Swords (needsTable: true) ---
    {
      id: 'wood_sword',
      pattern: ['M', 'M', 'S'],
      key: { M: ANY_PLANKS, S: I.STICK },
      result: { id: I.WOOD_SWORD, count: 1 },
      needsTable: true
    },
    {
      id: 'stone_sword',
      pattern: ['M', 'M', 'S'],
      key: { M: B.COBBLESTONE, S: I.STICK },
      result: { id: I.STONE_SWORD, count: 1 },
      needsTable: true
    },
    {
      id: 'iron_sword',
      pattern: ['M', 'M', 'S'],
      key: { M: I.IRON_INGOT, S: I.STICK },
      result: { id: I.IRON_SWORD, count: 1 },
      needsTable: true
    },
    {
      id: 'gold_sword',
      pattern: ['M', 'M', 'S'],
      key: { M: I.GOLD_INGOT, S: I.STICK },
      result: { id: I.GOLD_SWORD, count: 1 },
      needsTable: true
    },
    {
      id: 'diamond_sword',
      pattern: ['M', 'M', 'S'],
      key: { M: I.DIAMOND, S: I.STICK },
      result: { id: I.DIAMOND_SWORD, count: 1 },
      needsTable: true
    },

    // --- Combat, Utility & Architectural Recipes ---
    {
      id: 'bow',
      pattern: [' SW', 'S W', ' SW'],
      key: { S: I.STICK, W: [I.STRING, B.WOOL] },
      result: { id: I.BOW, count: 1 },
      needsTable: true
    },
    {
      id: 'arrow',
      pattern: ['F', 'S', 'L'],
      key: {
        F: [B.GRAVEL, B.COBBLESTONE],
        S: I.STICK,
        L: [I.FEATHER, B.OAK_LEAVES, B.BIRCH_LEAVES, B.SPRUCE_LEAVES, B.JUNGLE_LEAVES, B.ACACIA_LEAVES, B.CHERRY_LEAVES, B.WOOL]
      },
      result: { id: I.ARROW, count: 4 },
      needsTable: true
    },
    {
      id: 'bucket',
      pattern: ['I I', ' I '],
      key: { I: I.IRON_INGOT },
      result: { id: I.BUCKET, count: 1 },
      needsTable: true
    },
    {
      id: 'bed',
      pattern: ['WWW', 'PPP'],
      key: { W: ANY_WOOL, P: ANY_PLANKS },
      result: { id: B.BED, count: 1 },
      needsTable: true
    },
    {
      id: 'oak_door',
      pattern: ['PP', 'PP', 'PP'],
      key: { P: ANY_PLANKS },
      result: { id: B.OAK_DOOR_CLOSED, count: 3 },
      needsTable: true
    },
    {
      id: 'oak_fence',
      pattern: ['PSP', 'PSP'],
      key: { P: ANY_PLANKS, S: I.STICK },
      result: { id: B.OAK_FENCE, count: 3 },
      needsTable: true
    },
    {
      id: 'oak_slab',
      pattern: ['PPP'],
      key: { P: ANY_PLANKS },
      result: { id: B.OAK_SLAB, count: 6 },
      needsTable: true
    },
    {
      id: 'cobble_slab',
      pattern: ['CCC'],
      key: { C: B.COBBLESTONE },
      result: { id: B.COBBLE_SLAB, count: 6 },
      needsTable: true
    },

    // --- Leather Armor (needsTable: true) ---
    {
      id: 'leather_helmet',
      pattern: ['MMM', 'M M'],
      key: { M: I.LEATHER },
      result: { id: I.LEATHER_HELMET, count: 1 },
      needsTable: true
    },
    {
      id: 'leather_chestplate',
      pattern: ['M M', 'MMM', 'MMM'],
      key: { M: I.LEATHER },
      result: { id: I.LEATHER_CHESTPLATE, count: 1 },
      needsTable: true
    },
    {
      id: 'leather_leggings',
      pattern: ['MMM', 'M M', 'M M'],
      key: { M: I.LEATHER },
      result: { id: I.LEATHER_LEGGINGS, count: 1 },
      needsTable: true
    },
    {
      id: 'leather_boots',
      pattern: ['M M', 'M M'],
      key: { M: I.LEATHER },
      result: { id: I.LEATHER_BOOTS, count: 1 },
      needsTable: true
    },

    // --- Iron Armor (needsTable: true) ---
    {
      id: 'iron_helmet',
      pattern: ['MMM', 'M M'],
      key: { M: I.IRON_INGOT },
      result: { id: I.IRON_HELMET, count: 1 },
      needsTable: true
    },
    {
      id: 'iron_chestplate',
      pattern: ['M M', 'MMM', 'MMM'],
      key: { M: I.IRON_INGOT },
      result: { id: I.IRON_CHESTPLATE, count: 1 },
      needsTable: true
    },
    {
      id: 'iron_leggings',
      pattern: ['MMM', 'M M', 'M M'],
      key: { M: I.IRON_INGOT },
      result: { id: I.IRON_LEGGINGS, count: 1 },
      needsTable: true
    },
    {
      id: 'iron_boots',
      pattern: ['M M', 'M M'],
      key: { M: I.IRON_INGOT },
      result: { id: I.IRON_BOOTS, count: 1 },
      needsTable: true
    },

    // --- Diamond Armor (needsTable: true) ---
    {
      id: 'diamond_helmet',
      pattern: ['MMM', 'M M'],
      key: { M: I.DIAMOND },
      result: { id: I.DIAMOND_HELMET, count: 1 },
      needsTable: true
    },
    {
      id: 'diamond_chestplate',
      pattern: ['M M', 'MMM', 'MMM'],
      key: { M: I.DIAMOND },
      result: { id: I.DIAMOND_CHESTPLATE, count: 1 },
      needsTable: true
    },
    {
      id: 'diamond_leggings',
      pattern: ['MMM', 'M M', 'M M'],
      key: { M: I.DIAMOND },
      result: { id: I.DIAMOND_LEGGINGS, count: 1 },
      needsTable: true
    },
    {
      id: 'diamond_boots',
      pattern: ['M M', 'M M'],
      key: { M: I.DIAMOND },
      result: { id: I.DIAMOND_BOOTS, count: 1 },
      needsTable: true
    },

    // --- Wave 2 Wood Planks (needsTable: false) ---
    {
      id: 'jungle_planks',
      ingredients: [B.JUNGLE_LOG],
      result: { id: B.JUNGLE_PLANKS, count: 4 },
      needsTable: false
    },
    {
      id: 'acacia_planks',
      ingredients: [B.ACACIA_LOG],
      result: { id: B.ACACIA_PLANKS, count: 4 },
      needsTable: false
    },
    {
      id: 'cherry_planks',
      ingredients: [B.CHERRY_LOG],
      result: { id: B.CHERRY_PLANKS, count: 4 },
      needsTable: false
    },
    {
      id: 'crimson_planks',
      ingredients: [B.CRIMSON_STEM],
      result: { id: B.CRIMSON_PLANKS, count: 4 },
      needsTable: false
    },
    {
      id: 'warped_planks',
      ingredients: [B.WARPED_STEM],
      result: { id: B.WARPED_PLANKS, count: 4 },
      needsTable: false
    },

    // --- Wave 2 Brewing Ingredients, Paper & Books ---
    {
      id: 'sugar',
      ingredients: [B.SUGAR_CANE],
      result: { id: I.SUGAR, count: 1 },
      needsTable: false
    },
    {
      id: 'paper',
      pattern: ['SSS'],
      key: { S: B.SUGAR_CANE },
      result: { id: I.PAPER, count: 3 },
      needsTable: true
    },
    {
      id: 'book',
      ingredients: [I.PAPER, I.PAPER, I.PAPER, I.LEATHER],
      result: { id: I.BOOK, count: 1 },
      needsTable: false
    },
    {
      id: 'glass_bottle',
      pattern: ['G G', ' G '],
      key: { G: B.GLASS },
      result: { id: I.GLASS_BOTTLE, count: 3 },
      needsTable: true
    },
    {
      id: 'glistering_melon',
      ingredients: [I.MELON_SLICE, I.GOLD_INGOT],
      result: { id: I.GLISTERING_MELON, count: 1 },
      needsTable: false
    },
    {
      id: 'golden_carrot',
      pattern: [' G ', 'GCG', ' G '],
      key: { G: I.GOLD_INGOT, C: I.CARROT },
      result: { id: I.GOLDEN_CARROT, count: 1 },
      needsTable: true
    },
    {
      id: 'fermented_spider_eye',
      ingredients: [I.SPIDER_EYE, I.SUGAR, I.WHEAT_ITEM],
      result: { id: I.FERMENTED_SPIDER_EYE, count: 1 },
      needsTable: false
    },
    {
      id: 'magma_cream',
      ingredients: [I.BLAZE_POWDER, I.SLIMEBALL],
      result: { id: I.MAGMA_CREAM, count: 1 },
      needsTable: false
    },
    {
      id: 'melon_block',
      pattern: ['MMM', 'MMM', 'MMM'],
      key: { M: I.MELON_SLICE },
      result: { id: B.MELON, count: 1 },
      needsTable: true
    },

    // --- Wave 2 Workstations, Music & Mechanisms ---
    {
      id: 'anvil',
      pattern: ['BBB', ' I ', 'III'],
      key: { B: B.IRON_BLOCK, I: I.IRON_INGOT },
      result: { id: B.ANVIL, count: 1 },
      needsTable: true
    },
    {
      id: 'brewing_stand',
      pattern: [' R ', 'CCC'],
      key: { R: I.BLAZE_ROD, C: B.COBBLESTONE },
      result: { id: B.BREWING_STAND, count: 1 },
      needsTable: true
    },
    {
      id: 'jukebox',
      pattern: ['PPP', 'PDP', 'PPP'],
      key: { P: ANY_PLANKS, D: I.DIAMOND },
      result: { id: B.JUKEBOX, count: 1 },
      needsTable: true
    },
    {
      id: 'note_block',
      pattern: ['PPP', 'PRP', 'PPP'],
      key: { P: ANY_PLANKS, R: I.REDSTONE },
      result: { id: B.NOTE_BLOCK, count: 1 },
      needsTable: true
    },
    {
      id: 'disc_cat',
      pattern: ['CCC', 'CDC', 'CCC'],
      key: { C: I.COAL, D: I.DYE_GREEN },
      result: { id: I.DISC_CAT, count: 1 },
      needsTable: true
    },
    {
      id: 'disc_blocks',
      pattern: ['CCC', 'CDC', 'CCC'],
      key: { C: I.COAL, D: I.DYE_YELLOW },
      result: { id: I.DISC_BLOCKS, count: 1 },
      needsTable: true
    },
    {
      id: 'disc_chirp',
      pattern: ['CCC', 'CDC', 'CCC'],
      key: { C: I.COAL, D: I.DYE_RED },
      result: { id: I.DISC_CHIRP, count: 1 },
      needsTable: true
    },
    {
      id: 'disc_mall',
      pattern: ['CCC', 'CDC', 'CCC'],
      key: { C: I.COAL, D: I.DYE_PURPLE },
      result: { id: I.DISC_MALL, count: 1 },
      needsTable: true
    },
    {
      id: 'disc_pigstep',
      pattern: ['CCC', 'CDC', 'CCC'],
      key: { C: I.COAL, D: I.GOLD_INGOT },
      result: { id: I.DISC_PIGSTEP, count: 1 },
      needsTable: true
    },
    {
      id: 'disc_mellohi',
      pattern: ['CCC', 'CDC', 'CCC'],
      key: { C: I.COAL, D: [I.DYE_CYAN, I.DYE_WHITE] },
      result: { id: I.DISC_MELLOHI, count: 1 },
      needsTable: true
    },
    {
      id: 'rail',
      pattern: ['I I', 'ISI', 'I I'],
      key: { I: I.IRON_INGOT, S: I.STICK },
      result: { id: B.RAIL, count: 16 },
      needsTable: true
    },
    {
      id: 'powered_rail',
      pattern: ['G G', 'GSG', 'GRG'],
      key: { G: I.GOLD_INGOT, S: I.STICK, R: I.REDSTONE },
      result: { id: B.POWERED_RAIL, count: 6 },
      needsTable: true
    },
    {
      id: 'minecart',
      pattern: ['I I', 'III'],
      key: { I: I.IRON_INGOT },
      result: { id: I.MINECART, count: 1 },
      needsTable: true
    },
    {
      id: 'piston',
      pattern: ['PPP', 'CIC', 'CRC'],
      key: { P: ANY_PLANKS, C: B.COBBLESTONE, I: I.IRON_INGOT, R: I.REDSTONE },
      result: { id: B.PISTON, count: 1 },
      needsTable: true
    },
    {
      id: 'sticky_piston',
      ingredients: [B.PISTON, I.SLIMEBALL],
      result: { id: B.STICKY_PISTON, count: 1 },
      needsTable: false
    },
    {
      id: 'repeater',
      pattern: ['TRT', 'SSS'],
      key: { T: B.REDSTONE_TORCH, R: I.REDSTONE, S: B.STONE },
      result: { id: B.REPEATER, count: 1 },
      needsTable: true
    },
    {
      id: 'ender_chest',
      pattern: ['OOO', 'OEO', 'OOO'],
      key: { O: B.OBSIDIAN, E: I.EYE_OF_ENDER },
      result: { id: B.ENDER_CHEST, count: 1 },
      needsTable: true
    },

    // --- Wave 2 Endgame Gear & Utility ---
    {
      id: 'elytra',
      pattern: ['LNL', 'LFL', 'LFL'],
      key: { N: I.NETHER_STAR, L: I.LEATHER, F: I.FEATHER },
      result: { id: I.ELYTRA, count: 1 },
      needsTable: true
    },
    {
      id: 'firework_rocket',
      ingredients: [I.PAPER, I.GUNPOWDER],
      result: { id: I.FIREWORK_ROCKET, count: 3 },
      needsTable: false
    },
    {
      id: 'fishing_rod',
      pattern: ['  S', ' ST', 'S T'],
      key: { S: I.STICK, T: I.STRING },
      result: { id: I.FISHING_ROD, count: 1 },
      needsTable: true
    },

    // --- Wave 2 Decorative & Building Blocks ---
    {
      id: 'lantern',
      pattern: ['III', 'ITI', 'III'],
      key: { I: I.IRON_INGOT, T: B.TORCH },
      result: { id: B.LANTERN, count: 1 },
      needsTable: true
    },
    {
      id: 'campfire',
      pattern: [' S ', 'SCS', 'LLL'],
      key: { S: I.STICK, C: I.COAL, L: ANY_LOGS },
      result: { id: B.CAMPFIRE, count: 1 },
      needsTable: true
    },
    {
      id: 'oak_trapdoor',
      pattern: ['PPP', 'PPP'],
      key: { P: ANY_PLANKS },
      result: { id: B.OAK_TRAPDOOR, count: 2 },
      needsTable: true
    },
    {
      id: 'oak_sign',
      pattern: ['PPP', 'PPP', ' S '],
      key: { P: ANY_PLANKS, S: I.STICK },
      result: { id: B.OAK_SIGN, count: 3 },
      needsTable: true
    },
    {
      id: 'glass_pane',
      pattern: ['GGG', 'GGG'],
      key: { G: B.GLASS },
      result: { id: B.GLASS_PANE, count: 16 },
      needsTable: true
    },
    {
      id: 'iron_bars',
      pattern: ['III', 'III'],
      key: { I: I.IRON_INGOT },
      result: { id: B.IRON_BARS, count: 16 },
      needsTable: true
    },
    {
      id: 'stone_bricks',
      pattern: ['SS', 'SS'],
      key: { S: B.STONE },
      result: { id: B.STONE_BRICKS, count: 4 },
      needsTable: false
    },
    {
      id: 'nether_brick_fence',
      pattern: ['NNN', 'NNN'],
      key: { N: B.NETHER_BRICK },
      result: { id: B.NETHER_BRICK_FENCE, count: 6 },
      needsTable: true
    },

    // --- Wave 2 Carpets (8 colors) ---
    {
      id: 'carpet',
      pattern: ['WW'],
      key: { W: B.WOOL },
      result: { id: B.CARPET, count: 3 },
      needsTable: false
    },
    {
      id: 'carpet_red',
      pattern: ['WW'],
      key: { W: B.WOOL_RED },
      result: { id: B.CARPET_RED, count: 3 },
      needsTable: false
    },
    {
      id: 'carpet_blue',
      pattern: ['WW'],
      key: { W: B.WOOL_BLUE },
      result: { id: B.CARPET_BLUE, count: 3 },
      needsTable: false
    },
    {
      id: 'carpet_green',
      pattern: ['WW'],
      key: { W: B.WOOL_GREEN },
      result: { id: B.CARPET_GREEN, count: 3 },
      needsTable: false
    },
    {
      id: 'carpet_yellow',
      pattern: ['WW'],
      key: { W: B.WOOL_YELLOW },
      result: { id: B.CARPET_YELLOW, count: 3 },
      needsTable: false
    },
    {
      id: 'carpet_black',
      pattern: ['WW'],
      key: { W: B.WOOL_BLACK },
      result: { id: B.CARPET_BLACK, count: 3 },
      needsTable: false
    },
    {
      id: 'carpet_purple',
      pattern: ['WW'],
      key: { W: B.WOOL_PURPLE },
      result: { id: B.CARPET_PURPLE, count: 3 },
      needsTable: false
    },
    {
      id: 'carpet_cyan',
      pattern: ['WW'],
      key: { W: B.WOOL_CYAN },
      result: { id: B.CARPET_CYAN, count: 3 },
      needsTable: false
    },

    // --- Wave 2 Storage Blocks (bidirectional) ---
    {
      id: 'iron_block',
      pattern: ['III', 'III', 'III'],
      key: { I: I.IRON_INGOT },
      result: { id: B.IRON_BLOCK, count: 1 },
      needsTable: true
    },
    {
      id: 'iron_from_block',
      ingredients: [B.IRON_BLOCK],
      result: { id: I.IRON_INGOT, count: 9 },
      needsTable: false
    },
    {
      id: 'gold_block',
      pattern: ['GGG', 'GGG', 'GGG'],
      key: { G: I.GOLD_INGOT },
      result: { id: B.GOLD_BLOCK, count: 1 },
      needsTable: true
    },
    {
      id: 'gold_from_block',
      ingredients: [B.GOLD_BLOCK],
      result: { id: I.GOLD_INGOT, count: 9 },
      needsTable: false
    },
    {
      id: 'diamond_block',
      pattern: ['DDD', 'DDD', 'DDD'],
      key: { D: I.DIAMOND },
      result: { id: B.DIAMOND_BLOCK, count: 1 },
      needsTable: true
    },
    {
      id: 'diamond_from_block',
      ingredients: [B.DIAMOND_BLOCK],
      result: { id: I.DIAMOND, count: 9 },
      needsTable: false
    },

    // --- Wave 2 Dyes (8 colors) ---
    {
      id: 'dye_red',
      ingredients: [B.POPPY],
      result: { id: I.DYE_RED, count: 2 },
      needsTable: false
    },
    {
      id: 'dye_yellow',
      ingredients: [B.DANDELION],
      result: { id: I.DYE_YELLOW, count: 2 },
      needsTable: false
    },
    {
      id: 'dye_blue',
      ingredients: [I.LAPIS_LAZULI],
      result: { id: I.DYE_BLUE, count: 2 },
      needsTable: false
    },
    {
      id: 'dye_green',
      ingredients: [B.CACTUS],
      result: { id: I.DYE_GREEN, count: 1 },
      needsTable: false
    },
    {
      id: 'dye_black',
      ingredients: [I.INK_SAC],
      result: { id: I.DYE_BLACK, count: 2 },
      needsTable: false
    },
    {
      id: 'dye_white',
      ingredients: [I.BONE],
      result: { id: I.DYE_WHITE, count: 3 },
      needsTable: false
    },
    {
      id: 'dye_purple',
      ingredients: [I.DYE_RED, I.DYE_BLUE],
      result: { id: I.DYE_PURPLE, count: 2 },
      needsTable: false
    },
    {
      id: 'dye_cyan',
      ingredients: [I.DYE_BLUE, I.DYE_GREEN],
      result: { id: I.DYE_CYAN, count: 2 },
      needsTable: false
    },

    // --- Wave 2 Colored Wool ---
    {
      id: 'wool_red',
      ingredients: [ANY_WOOL, I.DYE_RED],
      result: { id: B.WOOL_RED, count: 1 },
      needsTable: false
    },
    {
      id: 'wool_blue',
      ingredients: [ANY_WOOL, I.DYE_BLUE],
      result: { id: B.WOOL_BLUE, count: 1 },
      needsTable: false
    },
    {
      id: 'wool_green',
      ingredients: [ANY_WOOL, I.DYE_GREEN],
      result: { id: B.WOOL_GREEN, count: 1 },
      needsTable: false
    },
    {
      id: 'wool_yellow',
      ingredients: [ANY_WOOL, I.DYE_YELLOW],
      result: { id: B.WOOL_YELLOW, count: 1 },
      needsTable: false
    },
    {
      id: 'wool_black',
      ingredients: [ANY_WOOL, I.DYE_BLACK],
      result: { id: B.WOOL_BLACK, count: 1 },
      needsTable: false
    },
    {
      id: 'wool_purple',
      ingredients: [ANY_WOOL, I.DYE_PURPLE],
      result: { id: B.WOOL_PURPLE, count: 1 },
      needsTable: false
    },
    {
      id: 'wool_cyan',
      ingredients: [ANY_WOOL, I.DYE_CYAN],
      result: { id: B.WOOL_CYAN, count: 1 },
      needsTable: false
    },
    {
      id: 'wool_white',
      ingredients: [ANY_WOOL, I.DYE_WHITE],
      result: { id: B.WOOL, count: 1 },
      needsTable: false
    },

    // --- Wave 2 Colored Concrete (8 colors) ---
    {
      id: 'concrete_white',
      ingredients: [ANY_SAND, ANY_SAND, B.GRAVEL, B.GRAVEL, I.DYE_WHITE],
      result: { id: B.CONCRETE_WHITE, count: 4 },
      needsTable: true
    },
    {
      id: 'concrete_red',
      ingredients: [ANY_SAND, ANY_SAND, B.GRAVEL, B.GRAVEL, I.DYE_RED],
      result: { id: B.CONCRETE_RED, count: 4 },
      needsTable: true
    },
    {
      id: 'concrete_blue',
      ingredients: [ANY_SAND, ANY_SAND, B.GRAVEL, B.GRAVEL, I.DYE_BLUE],
      result: { id: B.CONCRETE_BLUE, count: 4 },
      needsTable: true
    },
    {
      id: 'concrete_green',
      ingredients: [ANY_SAND, ANY_SAND, B.GRAVEL, B.GRAVEL, I.DYE_GREEN],
      result: { id: B.CONCRETE_GREEN, count: 4 },
      needsTable: true
    },
    {
      id: 'concrete_yellow',
      ingredients: [ANY_SAND, ANY_SAND, B.GRAVEL, B.GRAVEL, I.DYE_YELLOW],
      result: { id: B.CONCRETE_YELLOW, count: 4 },
      needsTable: true
    },
    {
      id: 'concrete_black',
      ingredients: [ANY_SAND, ANY_SAND, B.GRAVEL, B.GRAVEL, I.DYE_BLACK],
      result: { id: B.CONCRETE_BLACK, count: 4 },
      needsTable: true
    },
    {
      id: 'concrete_purple',
      ingredients: [ANY_SAND, ANY_SAND, B.GRAVEL, B.GRAVEL, I.DYE_PURPLE],
      result: { id: B.CONCRETE_PURPLE, count: 4 },
      needsTable: true
    },
    {
      id: 'concrete_cyan',
      ingredients: [ANY_SAND, ANY_SAND, B.GRAVEL, B.GRAVEL, I.DYE_CYAN],
      result: { id: B.CONCRETE_CYAN, count: 4 },
      needsTable: true
    },
    // --- v4 Economy, Geodes & Automation Redstone Recipes ---
    {
      id: 'emerald_block',
      pattern: ['EEE', 'EEE', 'EEE'],
      key: { E: I.EMERALD },
      result: { id: B.EMERALD_BLOCK, count: 1 },
      needsTable: true
    },
    {
      id: 'emerald_from_block',
      ingredients: [B.EMERALD_BLOCK],
      result: { id: I.EMERALD, count: 9 },
      needsTable: false
    },
    {
      id: 'hay_bale',
      pattern: ['WWW', 'WWW', 'WWW'],
      key: { W: I.WHEAT_ITEM },
      result: { id: B.HAY_BALE, count: 1 },
      needsTable: true
    },
    {
      id: 'wheat_from_hay_bale',
      ingredients: [B.HAY_BALE],
      result: { id: I.WHEAT_ITEM, count: 9 },
      needsTable: false
    },
    {
      id: 'amethyst_block',
      pattern: ['AA', 'AA'],
      key: { A: I.AMETHYST_SHARD },
      result: { id: B.AMETHYST_BLOCK, count: 1 },
      needsTable: false
    },
    {
      id: 'hopper',
      pattern: ['I I', 'ICI', ' I '],
      key: { I: I.IRON_INGOT, C: B.CHEST },
      result: { id: B.HOPPER, count: 1 },
      needsTable: true
    },
    {
      id: 'observer',
      pattern: ['CCC', 'RRQ', 'CCC'],
      key: { C: B.COBBLESTONE, R: I.REDSTONE, Q: I.NETHER_QUARTZ },
      result: { id: B.OBSERVER, count: 1 },
      needsTable: true
    },
    {
      id: 'dispenser',
      pattern: ['CCC', 'CBC', 'CRC'],
      key: { C: B.COBBLESTONE, B: I.BOW, R: I.REDSTONE },
      result: { id: B.DISPENSER, count: 1 },
      needsTable: true
    },
    {
      id: 'dropper',
      pattern: ['CCC', 'C C', 'CRC'],
      key: { C: B.COBBLESTONE, R: I.REDSTONE },
      result: { id: B.DROPPER, count: 1 },
      needsTable: true
    },
    {
      id: 'comparator',
      pattern: [' T ', 'TQT', 'SSS'],
      key: { T: B.REDSTONE_TORCH, Q: I.NETHER_QUARTZ, S: B.STONE },
      result: { id: B.COMPARATOR, count: 1 },
      needsTable: true
    },
    {
      id: 'nether_quartz_refine',
      ingredients: [B.NETHERRACK, B.SAND],
      result: { id: I.NETHER_QUARTZ, count: 2 },
      needsTable: false
    }
  ];

  var CREATIVE_TABS = {
    building: [
      B.GRASS, B.DIRT, B.PATH_BLOCK, B.FARMLAND, B.MOSS_BLOCK,
      B.STONE, B.COBBLESTONE, B.MOSSY_COBBLE, B.STONE_BRICKS,
      B.DEEPSLATE, B.REINFORCED_DEEPSLATE, B.SMOOTH_BASALT, B.CALCITE, B.AMETHYST_BLOCK,
      B.SCULK, B.SCULK_CATALYST,
      B.BRICKS, B.SAND, B.RED_SAND, B.SANDSTONE, B.GRAVEL, B.CLAY, B.TERRACOTTA, B.HAY_BALE,
      B.SNOW, B.ICE, B.BEDROCK, B.OBSIDIAN,
      B.NETHERRACK, B.NETHER_BRICK, B.SOUL_SAND, B.BASALT, B.GLOWSTONE, B.SHROOMLIGHT, B.END_STONE,
      B.CRIMSON_NYLIUM, B.CRIMSON_WART_BLOCK, B.WARPED_NYLIUM, B.WARPED_WART_BLOCK,
      B.OAK_LOG, B.OAK_PLANKS, B.BIRCH_LOG, B.BIRCH_PLANKS, B.SPRUCE_LOG, B.SPRUCE_PLANKS,
      B.JUNGLE_LOG, B.JUNGLE_PLANKS, B.ACACIA_LOG, B.ACACIA_PLANKS, B.CHERRY_LOG, B.CHERRY_PLANKS,
      B.CRIMSON_STEM, B.CRIMSON_PLANKS, B.WARPED_STEM, B.WARPED_PLANKS,
      B.OAK_STAIRS, B.COBBLE_STAIRS, B.OAK_SLAB, B.COBBLE_SLAB,
      B.OAK_FENCE, B.NETHER_BRICK_FENCE, B.GLASS, B.GLASS_PANE, B.IRON_BARS,
      B.COAL_ORE, B.IRON_ORE, B.GOLD_ORE, B.DIAMOND_ORE, B.REDSTONE_ORE, B.LAPIS_ORE, B.EMERALD_ORE,
      B.DEEPSLATE_DIAMOND_ORE, B.DEEPSLATE_EMERALD_ORE,
      B.IRON_BLOCK, B.GOLD_BLOCK, B.DIAMOND_BLOCK, B.EMERALD_BLOCK,
      B.WOOL, B.WOOL_RED, B.WOOL_BLUE, B.WOOL_GREEN, B.WOOL_YELLOW, B.WOOL_BLACK, B.WOOL_PURPLE, B.WOOL_CYAN,
      B.CONCRETE_WHITE, B.CONCRETE_RED, B.CONCRETE_BLUE, B.CONCRETE_GREEN,
      B.CONCRETE_YELLOW, B.CONCRETE_BLACK, B.CONCRETE_PURPLE, B.CONCRETE_CYAN,
      B.WATER, B.LAVA
    ],
    decoration: [
      B.CRAFTING_TABLE, B.FURNACE, B.CHEST, B.ENDER_CHEST, B.ANVIL, B.BREWING_STAND,
      B.ENCHANTING_TABLE, B.BOOKSHELF, B.JUKEBOX, B.BELL,
      B.TORCH, B.LANTERN, B.CAMPFIRE, B.FIRE, B.SOUL_FIRE,
      B.BED, B.OAK_DOOR_CLOSED, B.OAK_TRAPDOOR, B.OAK_SIGN, B.LADDER,
      B.CARPET, B.CARPET_RED, B.CARPET_BLUE, B.CARPET_GREEN,
      B.CARPET_YELLOW, B.CARPET_BLACK, B.CARPET_PURPLE, B.CARPET_CYAN,
      B.OAK_LEAVES, B.BIRCH_LEAVES, B.SPRUCE_LEAVES, B.JUNGLE_LEAVES, B.ACACIA_LEAVES, B.CHERRY_LEAVES,
      B.TALL_GRASS, B.POPPY, B.DANDELION, B.CACTUS, B.SUGAR_CANE, B.LILY_PAD, B.BAMBOO, B.MELON,
      B.GLOW_BERRIES_VINE, B.DRIPLEAF, B.SPORE_BLOSSOM, B.AMETHYST_CLUSTER, B.SCULK_VEIN,
      B.WITHER_SKULL_BLOCK, I.WITHER_SKELETON_SKULL, B.DRAGON_EGG, B.END_PORTAL_FRAME, B.PORTAL, B.END_PORTAL
    ],
    redstone: [
      I.REDSTONE, B.REDSTONE_TORCH, B.LEVER, B.STONE_BUTTON, B.PRESSURE_PLATE,
      B.REPEATER, B.COMPARATOR, B.OBSERVER, B.HOPPER, B.DISPENSER, B.DROPPER,
      B.SCULK_SENSOR, B.SCULK_SHRIEKER,
      B.REDSTONE_LAMP, B.NOTE_BLOCK, B.PISTON, B.STICKY_PISTON, B.TNT,
      B.RAIL, B.POWERED_RAIL, I.MINECART, I.OAK_BOAT, I.SADDLE, I.ELYTRA, I.FIREWORK_ROCKET
    ],
    combat: [
      I.WOOD_SWORD, I.STONE_SWORD, I.IRON_SWORD, I.GOLD_SWORD, I.DIAMOND_SWORD,
      I.BOW, I.ARROW, I.SHIELD,
      I.WOOD_PICKAXE, I.STONE_PICKAXE, I.IRON_PICKAXE, I.DIAMOND_PICKAXE,
      I.WOOD_AXE, I.STONE_AXE, I.IRON_AXE, I.DIAMOND_AXE,
      I.WOOD_SHOVEL, I.STONE_SHOVEL, I.IRON_SHOVEL, I.DIAMOND_SHOVEL,
      I.WOOD_HOE, I.STONE_HOE, I.IRON_HOE, I.DIAMOND_HOE,
      I.FLINT_AND_STEEL, I.FISHING_ROD, I.BUCKET, I.WATER_BUCKET, I.LAVA_BUCKET, I.NAME_TAG,
      I.LEATHER_HELMET, I.LEATHER_CHESTPLATE, I.LEATHER_LEGGINGS, I.LEATHER_BOOTS,
      I.IRON_HELMET, I.IRON_CHESTPLATE, I.IRON_LEGGINGS, I.IRON_BOOTS,
      I.DIAMOND_HELMET, I.DIAMOND_CHESTPLATE, I.DIAMOND_LEGGINGS, I.DIAMOND_BOOTS,
      I.ELYTRA
    ],
    food: [
      I.APPLE, I.GOLDEN_APPLE, I.BREAD, I.CARROT, I.GOLDEN_CARROT, I.MELON_SLICE, I.GLOW_BERRIES,
      I.RAW_PORK, I.COOKED_PORK, I.RAW_BEEF, I.COOKED_BEEF,
      I.RAW_CHICKEN, I.COOKED_CHICKEN, I.RAW_MUTTON, I.COOKED_MUTTON,
      I.RAW_RABBIT, I.COOKED_RABBIT, I.RAW_COD, I.COOKED_COD, I.RAW_SALMON, I.COOKED_SALMON,
      I.ROTTEN_FLESH, I.SPIDER_EYE, I.MILK_BUCKET,
      I.GLASS_BOTTLE, I.WATER_BOTTLE, I.POTION_AWKWARD, I.POTION_SWIFTNESS,
      I.POTION_HEALING, I.POTION_STRENGTH, I.POTION_FIRE_RES,
      I.POTION_NIGHT_VISION, I.POTION_INVISIBILITY, I.POTION_HARMING, I.POTION_REGEN
    ],
    materials: [
      I.STICK, I.COAL, I.IRON_INGOT, I.GOLD_INGOT, I.DIAMOND, I.LAPIS_LAZULI, I.EMERALD,
      I.REDSTONE, I.NETHER_QUARTZ, I.AMETHYST_SHARD, I.ECHO_SHARD,
      I.BRICK_ITEM, I.LEATHER, I.BONE, I.FEATHER, I.STRING, I.GUNPOWDER,
      I.SLIMEBALL, I.INK_SAC, I.PAPER, I.BOOK, I.ENCHANTED_BOOK,
      I.WHEAT_SEEDS, I.WHEAT_ITEM, I.SUGAR, I.NETHER_WART_ITEM,
      I.GLISTERING_MELON, I.FERMENTED_SPIDER_EYE,
      I.BLAZE_ROD, I.BLAZE_POWDER, I.GHAST_TEAR, I.MAGMA_CREAM,
      I.ENDER_PEARL, I.EYE_OF_ENDER, I.NETHER_STAR,
      I.DYE_RED, I.DYE_YELLOW, I.DYE_BLUE, I.DYE_GREEN,
      I.DYE_BLACK, I.DYE_WHITE, I.DYE_PURPLE, I.DYE_CYAN,
      I.DISC_CAT, I.DISC_BLOCKS, I.DISC_CHIRP, I.DISC_MALL, I.DISC_PIGSTEP, I.DISC_MELLOHI
    ],
    search: []
  };

  var _seenCreative = Object.create(null);
  var _tabOrder = ['building', 'decoration', 'redstone', 'combat', 'food', 'materials'];
  for (var _ti = 0; _ti < _tabOrder.length; _ti++) {
    var _tabArr = CREATIVE_TABS[_tabOrder[_ti]];
    for (var _ii = 0; _ii < _tabArr.length; _ii++) {
      var _cid = _tabArr[_ii];
      if (!_seenCreative[_cid]) {
        _seenCreative[_cid] = true;
        CREATIVE_TABS.search.push(_cid);
      }
    }
  }

  var CREATIVE_ITEMS = CREATIVE_TABS.search.slice();

  // Build normalized lookup table for /give and UI search
  var NAME_LOOKUP = {};
  var LOOKUP_ENTRIES = [];

  function normalizeKey(str) {
    return String(str).toLowerCase().trim().replace(/[\s\-]+/g, '_').replace(/[^a-z0-9_]/g, '');
  }

  function registerName(alias, id) {
    var norm = normalizeKey(alias);
    if (!norm) return;
    if (NAME_LOOKUP[norm] === undefined) {
      NAME_LOOKUP[norm] = id;
      LOOKUP_ENTRIES.push({ key: norm, id: id });
    }
  }

  var k;
  for (k in BLOCKS) {
    if (Object.prototype.hasOwnProperty.call(BLOCKS, k) && BLOCKS[k] > 0) {
      registerName(k, BLOCKS[k]);
      registerName(BLOCK_DEFS[BLOCKS[k]].name, BLOCKS[k]);
    }
  }
  for (k in ITEMS) {
    if (Object.prototype.hasOwnProperty.call(ITEMS, k)) {
      registerName(k, ITEMS[k]);
      registerName(ITEM_DEFS[ITEMS[k]].name, ITEMS[k]);
    }
  }

  var ALIASES = {
    cobble: B.COBBLESTONE,
    planks: B.OAK_PLANKS,
    plank: B.OAK_PLANKS,
    wood: B.OAK_PLANKS,
    log: B.OAK_LOG,
    leaves: B.OAK_LEAVES,
    grass: B.GRASS,
    tallgrass: B.TALL_GRASS,
    sugarcane: B.SUGAR_CANE,
    reeds: B.SUGAR_CANE,
    workbench: B.CRAFTING_TABLE,
    table: B.CRAFTING_TABLE,
    wool: B.WOOL,
    iron: I.IRON_INGOT,
    gold: I.GOLD_INGOT,
    brick: I.BRICK_ITEM,
    redstone: I.REDSTONE,
    pork: I.RAW_PORK,
    porkchop: I.RAW_PORK,
    beef: I.RAW_BEEF,
    steak: I.COOKED_BEEF,
    wood_pick: I.WOOD_PICKAXE,
    stone_pick: I.STONE_PICKAXE,
    iron_pick: I.IRON_PICKAXE,
    diamond_pick: I.DIAMOND_PICKAXE,
    door: B.OAK_DOOR_CLOSED,
    oak_door: B.OAK_DOOR_CLOSED,
    fence: B.OAK_FENCE,
    slab: B.OAK_SLAB,
    stairs: B.OAK_STAIRS,
    mossy: B.MOSSY_COBBLE,
    flint: I.FLINT_AND_STEEL,
    lighter: I.FLINT_AND_STEEL,
    nether_portal: B.PORTAL,
    waterbucket: I.WATER_BUCKET,
    lavabucket: I.LAVA_BUCKET,
    lapis: I.LAPIS_LAZULI,
    emerald: I.EMERALD,
    endstone: B.END_STONE,
    enchant: B.ENCHANTING_TABLE,
    enchant_table: B.ENCHANTING_TABLE,
    seeds: I.WHEAT_SEEDS,
    wheat: I.WHEAT_ITEM,
    lamp: B.REDSTONE_LAMP,
    button: B.STONE_BUTTON,
    plate: B.PRESSURE_PLATE,
    egg: B.DRAGON_EGG,
    pearl: I.ENDER_PEARL,
    eye: I.EYE_OF_ENDER,
    ender_eye: I.EYE_OF_ENDER,
    gapple: I.GOLDEN_APPLE,
    boat: I.OAK_BOAT,
    shield: I.SHIELD,
    // Wave 2 aliases
    wart: I.NETHER_WART_ITEM,
    wither_skull: I.WITHER_SKELETON_SKULL,
    skull: I.WITHER_SKELETON_SKULL,
    melon: B.MELON,
    bottle: I.GLASS_BOTTLE,
    milk: I.MILK_BUCKET,
    star: I.NETHER_STAR,
    cart: I.MINECART,
    wings: I.ELYTRA,
    rocket: I.FIREWORK_ROCKET,
    firework: I.FIREWORK_ROCKET,
    rod: I.FISHING_ROD,
    cod: I.RAW_COD,
    salmon: I.RAW_SALMON,
    fish: I.RAW_COD,
    nametag: I.NAME_TAG,
    bonemeal: I.DYE_WHITE,
    bone_meal: I.DYE_WHITE,
    trapdoor: B.OAK_TRAPDOOR,
    sign: B.OAK_SIGN,
    pane: B.GLASS_PANE,
    bars: B.IRON_BARS,
    noteblock: B.NOTE_BLOCK,
    enderchest: B.ENDER_CHEST,
    brewing: B.BREWING_STAND,
    cat: I.DISC_CAT,
    blocks: I.DISC_BLOCKS,
    chirp: I.DISC_CHIRP,
    mall: I.DISC_MALL,
    pigstep: I.DISC_PIGSTEP,
    mellohi: I.DISC_MELLOHI,
    // v4 aliases
    hay: B.HAY_BALE,
    path: B.PATH_BLOCK,
    dirt_path: B.PATH_BLOCK,
    moss: B.MOSS_BLOCK,
    glow_berries: I.GLOW_BERRIES,
    glowberries: I.GLOW_BERRIES,
    berries: I.GLOW_BERRIES,
    amethyst: I.AMETHYST_SHARD,
    shard: I.AMETHYST_SHARD,
    echo: I.ECHO_SHARD,
    quartz: I.NETHER_QUARTZ,
    sensor: B.SCULK_SENSOR,
    shrieker: B.SCULK_SHRIEKER,
    catalyst: B.SCULK_CATALYST,
    redstone_comparator: B.COMPARATOR
  };
  for (k in ALIASES) {
    if (Object.prototype.hasOwnProperty.call(ALIASES, k)) {
      registerName(k, ALIASES[k]);
    }
  }

  function getEnchantTarget(itemId) {
    var item = ITEM_DEFS[itemId];
    if (!item) return null;
    if (item.armorSlot >= 0 && item.armorSlot <= 3) return 'armor';
    if (
      item.toolType === 'sword' ||
      item.toolType === 'pickaxe' ||
      item.toolType === 'axe' ||
      item.toolType === 'shovel' ||
      item.toolType === 'hoe' ||
      item.toolType === 'bow' ||
      item.toolType === 'shield' ||
      item.toolType === 'fishing_rod'
    ) {
      return item.toolType;
    }
    return null;
  }

  function formatEnchantLabel(id, level) {
    var def = ENCHANTS[id];
    var name = def ? def.name : String(id);
    var lvl = level | 0;
    if (lvl <= 0) return name;
    var roman = lvl < ROMAN_LEVELS.length ? ROMAN_LEVELS[lvl] : String(lvl);
    return name + ' ' + roman;
  }

  function getPlayerSkinId(skinName) {
    var s = String(skinName || 'steve').toLowerCase();
    if (s === 'alex') return SKINS.ALEX;
    if (s === 'knight') return SKINS.KNIGHT;
    if (s === 'explorer') return SKINS.EXPLORER;
    return SKINS.STEVE;
  }

  var Registry = {
    isBlock: function (id) {
      return !!(id > 0 && id < 256 && BLOCK_DEFS[id]);
    },

    getBlockInfo: function (id) {
      if (id >= 0 && id < BLOCK_DEFS.length) {
        return BLOCK_DEFS[id] || null;
      }
      return null;
    },

    getItemInfo: function (id) {
      return ITEM_DEFS[id] || null;
    },

    getBiomeData: function (id) {
      if (id >= 0 && id < BIOME_DATA.length && BIOME_DATA[id]) {
        return BIOME_DATA[id];
      }
      return BIOME_DATA[BIOMES.PLAINS];
    },

    getFaceTex: function (blockId, faceDir) {
      var info = BLOCK_DEFS[blockId];
      if (!info) return 0;
      var dir = (faceDir >= 0 && faceDir < 6) ? faceDir : 0;
      return info.faces[dir];
    },

    isSolid: function (id) {
      var info = BLOCK_DEFS[id];
      return info ? info.solid : false;
    },

    isOpaque: function (id) {
      var info = BLOCK_DEFS[id];
      return info ? info.opaque : false;
    },

    isTransparent: function (id) {
      var info = BLOCK_DEFS[id];
      return info ? info.transparent : true;
    },

    isCutout: function (id) {
      var info = BLOCK_DEFS[id];
      return info ? info.cutout : false;
    },

    isTranslucent: function (id) {
      var info = BLOCK_DEFS[id];
      return info ? info.translucent : false;
    },

    isCross: function (id) {
      var info = BLOCK_DEFS[id];
      return info ? info.cross : false;
    },

    isFluid: function (id) {
      var info = BLOCK_DEFS[id];
      return info ? info.fluid : false;
    },

    isClimbable: function (id) {
      var info = BLOCK_DEFS[id];
      return info ? info.climbable : false;
    },

    isDoor: function (id) {
      var info = BLOCK_DEFS[id];
      return info ? !!info.isDoor : false;
    },

    isFence: function (id) {
      var info = BLOCK_DEFS[id];
      return info ? !!info.isFence : false;
    },

    isSlab: function (id) {
      var info = BLOCK_DEFS[id];
      return info ? !!info.isSlab : false;
    },

    isStairs: function (id) {
      var info = BLOCK_DEFS[id];
      return info ? !!info.isStairs : false;
    },

    isBed: function (id) {
      var info = BLOCK_DEFS[id];
      return info ? !!info.isBed : false;
    },

    isPortal: function (id) {
      var info = BLOCK_DEFS[id];
      return info ? !!info.isPortal : false;
    },

    isEndPortal: function (id) {
      var info = BLOCK_DEFS[id];
      return info ? !!info.isEndPortal : false;
    },

    isFire: function (id) {
      var info = BLOCK_DEFS[id];
      return info ? !!info.isFire : false;
    },

    isArmor: function (id) {
      var item = ITEM_DEFS[id];
      return item ? (item.armorSlot >= 0 && item.armorSlot <= 3) : false;
    },

    getArmorSlot: function (id) {
      var item = ITEM_DEFS[id];
      return (item && item.armorSlot >= 0 && item.armorSlot <= 3) ? item.armorSlot : -1;
    },

    getArmorDefense: function (id) {
      var item = ITEM_DEFS[id];
      return (item && item.defense > 0) ? item.defense : 0;
    },

    getLightEmission: function (id) {
      var info = BLOCK_DEFS[id];
      return info ? info.light : 0;
    },

    getHardness: function (id) {
      var info = BLOCK_DEFS[id];
      return info ? info.hardness : 0;
    },

    canHarvest: function (blockId, heldItemId) {
      var info = BLOCK_DEFS[blockId];
      if (!info || blockId === B.AIR || info.hardness < 0 || info.fluid) {
        return false;
      }
      if (info.minTier <= 0) {
        return true;
      }
      var item = heldItemId ? ITEM_DEFS[heldItemId] : null;
      if (!item || !item.toolType) {
        return false;
      }
      return item.toolType === info.tool && item.toolTier >= info.minTier;
    },

    getBreakTime: function (blockId, heldItemId, enchants) {
      var info = BLOCK_DEFS[blockId];
      if (!info || info.hardness < 0 || info.fluid) {
        return Infinity;
      }
      if (info.hardness === 0) {
        return 0;
      }
      var harvestable = Registry.canHarvest(blockId, heldItemId);
      var item = heldItemId ? ITEM_DEFS[heldItemId] : null;
      var speed = 1.0;
      if (item && info.tool && item.toolType === info.tool) {
        speed = item.mineSpeed;
        if (enchants && enchants.efficiency > 0) {
          speed += enchants.efficiency * enchants.efficiency + 1;
        }
      } else if (info.material === 'leaves' && item && item.toolType === 'sword') {
        speed = 1.5;
      }
      var mult = harvestable ? 1.5 : 5.0;
      return (info.hardness * mult) / speed;
    },

    getBlockDrop: function (blockId, heldItemId, rng, meta) {
      if (!Registry.canHarvest(blockId, heldItemId)) {
        return null;
      }
      var info = BLOCK_DEFS[blockId];
      if (!info) return null;
      // Support legacy 3-arg callers passing (blockId, heldItemId, blockMeta)
      if (typeof rng === 'number' && meta === undefined) {
        meta = rng;
        rng = null;
      }
      var r = typeof rng === 'function' ? rng() : Math.random();

      if (blockId === B.OAK_LEAVES || blockId === B.BIRCH_LEAVES || blockId === B.SPRUCE_LEAVES ||
          blockId === B.JUNGLE_LEAVES || blockId === B.ACACIA_LEAVES || blockId === B.CHERRY_LEAVES) {
        var chance = blockId === B.OAK_LEAVES ? 0.12 : 0.05;
        return r < chance ? { id: I.APPLE, count: 1 } : null;
      }

      if (blockId === B.TALL_GRASS) {
        return r < 0.16 ? { id: I.WHEAT_SEEDS, count: 1 } : null;
      }

      if (blockId === B.WHEAT) {
        var stage = (meta !== undefined ? meta : 0) & 3;
        if (stage >= 3) {
          var extraSeeds = 1 + Math.floor(r * 3);
          return {
            id: I.WHEAT_ITEM,
            count: 1,
            extra: [{ id: I.WHEAT_SEEDS, count: extraSeeds }]
          };
        }
        return { id: I.WHEAT_SEEDS, count: 1 };
      }

      if (blockId === B.NETHER_WART) {
        var nwStage = (meta !== undefined ? meta : 0) & 3;
        if (nwStage >= 3) {
          return { id: I.NETHER_WART_ITEM, count: 2 + Math.floor(r * 3) };
        }
        return { id: I.NETHER_WART_ITEM, count: 1 };
      }

      if (info.drop > 0 && (info.dropCount > 0 || info.dropMax > 0)) {
        var count = info.dropCount;
        if (info.dropMax > info.dropMin) {
          count = info.dropMin + Math.floor(r * (info.dropMax - info.dropMin + 1));
        }
        return { id: info.drop, count: count };
      }
      return null;
    },

    getSmeltResult: function (inputId) {
      var out = SMELT_RECIPES[inputId];
      return out ? { id: out.id, count: out.count } : null;
    },

    getFuelTime: function (itemId) {
      return FUEL_TIMES[itemId] || 0;
    },

    matchesIngredient: function (itemId, spec) {
      if (spec === null || spec === undefined) {
        return !itemId;
      }
      if (Array.isArray(spec)) {
        for (var i = 0; i < spec.length; i++) {
          if (spec[i] === itemId) return true;
        }
        return false;
      }
      return itemId === spec;
    },

    findItemByName: function (str) {
      if (str === null || str === undefined) return null;
      var trimmed = String(str).trim();
      if (!trimmed) return null;

      if (/^\d+$/.test(trimmed)) {
        var num = parseInt(trimmed, 10);
        return ITEM_DEFS[num] ? num : null;
      }

      var norm = normalizeKey(trimmed);
      if (!norm) return null;

      if (NAME_LOOKUP[norm] !== undefined) {
        return NAME_LOOKUP[norm];
      }

      var i;
      for (i = 0; i < LOOKUP_ENTRIES.length; i++) {
        if (LOOKUP_ENTRIES[i].key.indexOf(norm) === 0) {
          return LOOKUP_ENTRIES[i].id;
        }
      }
      for (i = 0; i < LOOKUP_ENTRIES.length; i++) {
        if (LOOKUP_ENTRIES[i].key.indexOf(norm) !== -1) {
          return LOOKUP_ENTRIES[i].id;
        }
      }
      return null;
    }
  };

  MC.CONST = CONST;
  MC.BLOCKS = BLOCKS;
  MC.BLOCK_DATA = BLOCK_DEFS;
  MC.BLOCK_DEFS = BLOCK_DEFS;
  MC.ITEMS = ITEMS;
  MC.ITEM_DATA = ITEM_DEFS;
  MC.ITEM_DEFS = ITEM_DEFS;
  MC.TEX = TEX;
  MC.SKINS = SKINS;
  MC.PLAYER_SKINS = PLAYER_SKINS;
  MC.BIOMES = BIOMES;
  MC.BIOME_NAMES = BIOME_NAMES;
  MC.BIOME_DATA = BIOME_DATA;
  MC.ENCHANTS = ENCHANTS;
  MC.getEnchantTarget = getEnchantTarget;
  MC.formatEnchantLabel = formatEnchantLabel;
  MC.getPlayerSkinId = getPlayerSkinId;
  MC.TAGS = TAGS;
  MC.RECIPES = RECIPES;
  MC.SMELT_RECIPES = SMELT_RECIPES;
  MC.FUEL_TIMES = FUEL_TIMES;
  MC.CREATIVE_TABS = CREATIVE_TABS;
  MC.CREATIVE_ITEMS = CREATIVE_ITEMS;
  MC.Registry = Registry;
  MC.findItemByName = Registry.findItemByName;
})(window.MC = window.MC || {});
