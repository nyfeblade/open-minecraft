(function (MC) {
  'use strict';

  var CONST = {
    CHUNK_X: 16,
    CHUNK_Y: 128,
    CHUNK_Z: 16,
    SEA_LEVEL: 44,
    DEFAULT_RENDER_DIST: 6,
    MAX_LIGHT: 15,
    TEX_COUNT: 80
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
    FIRE: 54
  };

  var ITEMS = {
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
    BONE: 155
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
    RESERVED_74: 74,
    RESERVED_75: 75,
    RESERVED_76: 76,
    RESERVED_77: 77,
    RESERVED_78: 78,
    RESERVED_79: 79
  };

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
    NETHER: 9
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
    'The Nether'
  ];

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

  var BLOCK_DEFS = new Array(55);

  function defBlock(id, name, opts) {
    var opaque = opts.opaque !== undefined ? opts.opaque : true;
    var solid = opts.solid !== undefined ? opts.solid : true;
    var drop = opts.drop !== undefined ? opts.drop : id;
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
      isDoor: !!opts.isDoor,
      doorOpen: !!opts.doorOpen,
      isFence: !!opts.isFence,
      isSlab: !!opts.isSlab,
      isBed: !!opts.isBed,
      isFire: !!opts.isFire,
      light: opts.light || 0,
      hardness: hardness,
      blastResist: blastResist,
      tool: opts.tool || null,
      minTier: opts.minTier || 0,
      drop: drop,
      dropCount: dropCount,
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
    hardness: 0.5, tool: 'shovel', material: 'sand',
    faces: allFaces(T.SAND)
  });
  defBlock(B.SANDSTONE, 'Sandstone', {
    hardness: 0.8, tool: 'pickaxe', minTier: 1, material: 'stone',
    faces: pillarFaces(T.SANDSTONE_TOP, T.SANDSTONE_SIDE)
  });
  defBlock(B.GRAVEL, 'Gravel', {
    hardness: 0.6, tool: 'shovel', material: 'gravel',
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
    hardness: 3.5, tool: 'pickaxe', minTier: 1, material: 'stone',
    faces: frontFaces(T.FURNACE_TOP, T.FURNACE_SIDE, T.FURNACE_FRONT)
  });
  defBlock(B.FURNACE_LIT, 'Lit Furnace', {
    light: 13, hardness: 3.5, tool: 'pickaxe', minTier: 1, drop: B.FURNACE, material: 'stone',
    faces: frontFaces(T.FURNACE_TOP, T.FURNACE_SIDE, T.FURNACE_LIT_FRONT)
  });
  defBlock(B.CHEST, 'Chest', {
    hardness: 2.5, tool: 'axe', material: 'wood',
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
    solid: false, opaque: false, cutout: true, climbable: true, hardness: 0.4, tool: 'axe', material: 'wood',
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
    solid: true, opaque: false, cutout: true, hardness: 3.0, tool: 'axe',
    drop: B.OAK_DOOR_CLOSED, isDoor: true, doorOpen: false, material: 'wood',
    faces: allFaces(T.OAK_DOOR)
  });
  defBlock(B.OAK_DOOR_OPEN, 'Oak Door (Open)', {
    solid: false, opaque: false, cutout: true, hardness: 3.0, tool: 'axe',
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
    solid: true, opaque: false, hardness: 0.5,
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

  var FUEL_TIMES = {};
  FUEL_TIMES[I.LAVA_BUCKET] = 100;
  FUEL_TIMES[I.COAL] = 80;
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
  FUEL_TIMES[B.OAK_SLAB] = 8;
  FUEL_TIMES[I.STICK] = 5;
  FUEL_TIMES[B.WOOL] = 5;
  FUEL_TIMES[I.WOOD_PICKAXE] = 10;
  FUEL_TIMES[I.WOOD_AXE] = 10;
  FUEL_TIMES[I.WOOD_SHOVEL] = 10;
  FUEL_TIMES[I.WOOD_SWORD] = 10;

  var SMELT_RECIPES = {};
  SMELT_RECIPES[B.IRON_ORE] = { id: I.IRON_INGOT, count: 1 };
  SMELT_RECIPES[B.GOLD_ORE] = { id: I.GOLD_INGOT, count: 1 };
  SMELT_RECIPES[B.SAND] = { id: B.GLASS, count: 1 };
  SMELT_RECIPES[B.COBBLESTONE] = { id: B.STONE, count: 1 };
  SMELT_RECIPES[B.CLAY] = { id: I.BRICK_ITEM, count: 1 };
  SMELT_RECIPES[I.RAW_PORK] = { id: I.COOKED_PORK, count: 1 };
  SMELT_RECIPES[I.RAW_BEEF] = { id: I.COOKED_BEEF, count: 1 };
  SMELT_RECIPES[B.OAK_LOG] = { id: I.COAL, count: 1 };
  SMELT_RECIPES[B.BIRCH_LOG] = { id: I.COAL, count: 1 };
  SMELT_RECIPES[B.SPRUCE_LOG] = { id: I.COAL, count: 1 };

  var ITEM_DEFS = {};

  function defItem(id, name, opts) {
    var o = opts || {};
    ITEM_DEFS[id] = {
      id: id,
      name: name,
      isBlock: !!o.isBlock,
      maxStack: o.maxStack !== undefined ? o.maxStack : 64,
      toolType: o.toolType || null,
      toolTier: o.toolTier || 0,
      mineSpeed: o.mineSpeed !== undefined ? o.mineSpeed : 1,
      damage: o.damage !== undefined ? o.damage : 1,
      durability: o.durability || 0,
      armorSlot: o.armorSlot !== undefined ? o.armorSlot : -1,
      defense: o.defense || 0,
      food: o.food || 0,
      saturation: o.saturation || 0,
      fuelTime: o.fuelTime !== undefined ? o.fuelTime : (FUEL_TIMES[id] || 0)
    };
  }

  for (var bid = 1; bid < BLOCK_DEFS.length; bid++) {
    defItem(bid, BLOCK_DEFS[bid].name, { isBlock: true, maxStack: 64 });
  }

  defItem(I.STICK, 'Stick');
  defItem(I.COAL, 'Coal');
  defItem(I.IRON_INGOT, 'Iron Ingot');
  defItem(I.GOLD_INGOT, 'Gold Ingot');
  defItem(I.DIAMOND, 'Diamond');
  defItem(I.REDSTONE, 'Redstone Dust');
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

  var TAGS = {
    PLANKS: [B.OAK_PLANKS, B.BIRCH_PLANKS, B.SPRUCE_PLANKS],
    LOGS: [B.OAK_LOG, B.BIRCH_LOG, B.SPRUCE_LOG],
    LEAVES: [B.OAK_LEAVES, B.BIRCH_LEAVES, B.SPRUCE_LEAVES],
    ORES: [B.COAL_ORE, B.IRON_ORE, B.GOLD_ORE, B.DIAMOND_ORE, B.REDSTONE_ORE],
    FLOWERS: [B.POPPY, B.DANDELION]
  };

  var ANY_PLANKS = TAGS.PLANKS;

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
      id: 'torch_redstone',
      pattern: ['R', 'S'],
      key: { R: I.REDSTONE, S: I.STICK },
      result: { id: B.TORCH, count: 4 },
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
      key: { S: B.SUGAR_CANE },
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
      id: 'ladder',
      pattern: ['S S', 'SSS', 'S S'],
      key: { S: I.STICK },
      result: { id: B.LADDER, count: 3 },
      needsTable: true
    },
    {
      id: 'tnt',
      pattern: ['CSC', 'SCS', 'CSC'],
      key: { C: [I.COAL, I.REDSTONE], S: B.SAND },
      result: { id: B.TNT, count: 1 },
      needsTable: true
    },
    {
      id: 'bread',
      pattern: ['SSS'],
      key: { S: [B.SUGAR_CANE, B.TALL_GRASS] },
      result: { id: I.BREAD, count: 1 },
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
      id: 'diamond_sword',
      pattern: ['M', 'M', 'S'],
      key: { M: I.DIAMOND, S: I.STICK },
      result: { id: I.DIAMOND_SWORD, count: 1 },
      needsTable: true
    },

    // --- Wave 3 Combat, Utility & Architectural Recipes ---
    {
      id: 'flint_and_steel',
      ingredients: [I.IRON_INGOT, B.GRAVEL],
      result: { id: I.FLINT_AND_STEEL, count: 1 },
      needsTable: false
    },
    {
      id: 'bow',
      pattern: [' SW', 'S W', ' SW'],
      key: { S: I.STICK, W: B.WOOL },
      result: { id: I.BOW, count: 1 },
      needsTable: true
    },
    {
      id: 'arrow',
      pattern: ['F', 'S', 'L'],
      key: {
        F: [B.GRAVEL, B.COBBLESTONE],
        S: I.STICK,
        L: [B.OAK_LEAVES, B.BIRCH_LEAVES, B.SPRUCE_LEAVES, B.WOOL]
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
      key: { W: B.WOOL, P: ANY_PLANKS },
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
    }
  ];

  var CREATIVE_TABS = {
    building: [
      B.STONE, B.COBBLESTONE, B.MOSSY_COBBLE, B.BRICKS, B.SANDSTONE,
      B.OBSIDIAN, B.NETHERRACK, B.GLOWSTONE,
      B.OAK_PLANKS, B.BIRCH_PLANKS, B.SPRUCE_PLANKS,
      B.OAK_SLAB, B.COBBLE_SLAB, B.OAK_FENCE,
      B.GLASS, B.WOOL, B.BEDROCK
    ],
    natural: [
      B.GRASS, B.DIRT, B.SAND, B.GRAVEL, B.CLAY, B.SNOW, B.ICE,
      B.OAK_LOG, B.OAK_LEAVES, B.BIRCH_LOG, B.BIRCH_LEAVES, B.SPRUCE_LOG, B.SPRUCE_LEAVES,
      B.COAL_ORE, B.IRON_ORE, B.GOLD_ORE, B.DIAMOND_ORE, B.REDSTONE_ORE,
      B.CACTUS, B.TALL_GRASS, B.POPPY, B.DANDELION, B.SUGAR_CANE,
      B.WATER, B.LAVA
    ],
    functional: [
      B.CRAFTING_TABLE, B.FURNACE, B.CHEST, B.BED, B.OAK_DOOR_CLOSED,
      B.TORCH, B.LADDER, B.TNT, B.PORTAL, B.FIRE
    ],
    tools: [
      I.WOOD_PICKAXE, I.STONE_PICKAXE, I.IRON_PICKAXE, I.DIAMOND_PICKAXE,
      I.WOOD_AXE, I.STONE_AXE, I.IRON_AXE, I.DIAMOND_AXE,
      I.WOOD_SHOVEL, I.STONE_SHOVEL, I.IRON_SHOVEL, I.DIAMOND_SHOVEL,
      I.WOOD_SWORD, I.STONE_SWORD, I.IRON_SWORD, I.DIAMOND_SWORD,
      I.BOW, I.ARROW, I.FLINT_AND_STEEL,
      I.BUCKET, I.WATER_BUCKET, I.LAVA_BUCKET,
      I.LEATHER_HELMET, I.LEATHER_CHESTPLATE, I.LEATHER_LEGGINGS, I.LEATHER_BOOTS,
      I.IRON_HELMET, I.IRON_CHESTPLATE, I.IRON_LEGGINGS, I.IRON_BOOTS,
      I.DIAMOND_HELMET, I.DIAMOND_CHESTPLATE, I.DIAMOND_LEGGINGS, I.DIAMOND_BOOTS
    ],
    materials: [
      I.STICK, I.COAL, I.IRON_INGOT, I.GOLD_INGOT, I.DIAMOND, I.REDSTONE, I.BRICK_ITEM,
      I.LEATHER, I.BONE
    ],
    food: [
      I.APPLE, I.BREAD, I.RAW_PORK, I.COOKED_PORK, I.RAW_BEEF, I.COOKED_BEEF
    ]
  };

  var CREATIVE_ITEMS = [].concat(
    CREATIVE_TABS.building,
    CREATIVE_TABS.natural,
    CREATIVE_TABS.functional,
    CREATIVE_TABS.tools,
    CREATIVE_TABS.materials,
    CREATIVE_TABS.food
  );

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
    mossy: B.MOSSY_COBBLE,
    flint: I.FLINT_AND_STEEL,
    lighter: I.FLINT_AND_STEEL,
    nether_portal: B.PORTAL,
    waterbucket: I.WATER_BUCKET,
    lavabucket: I.LAVA_BUCKET
  };
  for (k in ALIASES) {
    if (Object.prototype.hasOwnProperty.call(ALIASES, k)) {
      registerName(k, ALIASES[k]);
    }
  }

  var Registry = {
    getBlockInfo: function (id) {
      if (id >= 0 && id < BLOCK_DEFS.length) {
        return BLOCK_DEFS[id] || null;
      }
      return null;
    },

    getItemInfo: function (id) {
      return ITEM_DEFS[id] || null;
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

    isBed: function (id) {
      var info = BLOCK_DEFS[id];
      return info ? !!info.isBed : false;
    },

    isPortal: function (id) {
      var info = BLOCK_DEFS[id];
      return info ? !!info.isPortal : false;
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

    getBreakTime: function (blockId, heldItemId) {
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
      } else if (info.material === 'leaves' && item && item.toolType === 'sword') {
        speed = 1.5;
      }
      var mult = harvestable ? 1.5 : 5.0;
      return (info.hardness * mult) / speed;
    },

    getBlockDrop: function (blockId, heldItemId, rng) {
      if (!Registry.canHarvest(blockId, heldItemId)) {
        return null;
      }
      var info = BLOCK_DEFS[blockId];
      if (!info) return null;

      if (blockId === B.OAK_LEAVES || blockId === B.BIRCH_LEAVES || blockId === B.SPRUCE_LEAVES) {
        var r = typeof rng === 'function' ? rng() : Math.random();
        var chance = blockId === B.OAK_LEAVES ? 0.12 : 0.05;
        return r < chance ? { id: I.APPLE, count: 1 } : null;
      }

      if (info.drop > 0 && info.dropCount > 0) {
        return { id: info.drop, count: info.dropCount };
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
  MC.ITEMS = ITEMS;
  MC.TEX = TEX;
  MC.BIOMES = BIOMES;
  MC.BIOME_NAMES = BIOME_NAMES;
  MC.TAGS = TAGS;
  MC.RECIPES = RECIPES;
  MC.SMELT_RECIPES = SMELT_RECIPES;
  MC.FUEL_TIMES = FUEL_TIMES;
  MC.CREATIVE_TABS = CREATIVE_TABS;
  MC.CREATIVE_ITEMS = CREATIVE_ITEMS;
  MC.Registry = Registry;
  MC.findItemByName = Registry.findItemByName;
})(window.MC = window.MC || {});
