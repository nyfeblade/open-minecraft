(function (MC) {
  'use strict';

  const CHUNK_X = 16;
  const CHUNK_Z = 16;
  const AO_CURVE = [0.45, 0.65, 0.83, 1.0];

  // Face directions: 0:+Y, 1:-Y, 2:+X, 3:-X, 4:+Z, 5:-Z
  // uAxis stays horizontal on side faces so side textures orient upright (v=0 at +Y top).
  const FACES = [
    { dir: 0, nx: 0,  ny: 1,  nz: 0,  axis: 1, off: 1, uAxis: 0, vAxis: 2, rev: true,  side: false, flipU: false },
    { dir: 1, nx: 0,  ny: -1, nz: 0,  axis: 1, off: 0, uAxis: 0, vAxis: 2, rev: false, side: false, flipU: false },
    { dir: 2, nx: 1,  ny: 0,  nz: 0,  axis: 0, off: 1, uAxis: 2, vAxis: 1, rev: true,  side: true,  flipU: true  },
    { dir: 3, nx: -1, ny: 0,  nz: 0,  axis: 0, off: 0, uAxis: 2, vAxis: 1, rev: false, side: true,  flipU: false },
    { dir: 4, nx: 0,  ny: 0,  nz: 1,  axis: 2, off: 1, uAxis: 0, vAxis: 1, rev: false, side: true,  flipU: false },
    { dir: 5, nx: 0,  ny: 0,  nz: -1, axis: 2, off: 0, uAxis: 0, vAxis: 1, rev: true,  side: true,  flipU: true  },
  ];

  // Facing metadata (meta & 3): 0=South(+Z -> face 4), 1=North(-Z -> face 5), 2=West(-X -> face 3), 3=East(+X -> face 2)
  const FACING_TO_FACE = [4, 5, 3, 2];
  // 6-way facing metadata (meta & 7): 0=+Z(4), 1=-Z(5), 2=-X(3), 3=+X(2), 4=+Y(0), 5=-Y(1)
  const PISTON_FACING_TO_FACE = [4, 5, 3, 2, 0, 1];
  const OPPOSITE_FACE = [1, 0, 3, 2, 5, 4];

  function isBlockId(id) {
    return (MC.Registry && typeof MC.Registry.isBlock === 'function')
      ? MC.Registry.isBlock(id)
      : ((id > 0 && id < 100) || (id >= 190 && id <= 254));
  }

  // Fallback biome grass & foliage tint palettes (overridden by MC.BIOME_DATA when present)
  const DEFAULT_GRASS_TINTS = [
    [0.56, 0.76, 0.40], // 0: OCEAN
    [0.56, 0.76, 0.40], // 1: BEACH
    [0.57, 0.78, 0.35], // 2: PLAINS
    [0.47, 0.75, 0.35], // 3: FOREST
    [0.53, 0.76, 0.40], // 4: BIRCH_FOREST
    [0.52, 0.69, 0.52], // 5: TAIGA
    [0.75, 0.72, 0.42], // 6: DESERT
    [0.54, 0.71, 0.48], // 7: MOUNTAINS
    [0.56, 0.76, 0.40], // 8: RIVER
    [0.58, 0.68, 0.45], // 9: NETHER
    [0.58, 0.68, 0.45], // 10: THE_END
    [0.35, 0.80, 0.24], // 11: JUNGLE
    [0.42, 0.44, 0.22], // 12: SWAMP
    [0.75, 0.70, 0.33], // 13: SAVANNA
    [0.56, 0.51, 0.30], // 14: BADLANDS
    [0.71, 0.86, 0.42], // 15: CHERRY_GROVE
    [0.58, 0.20, 0.22], // 16: CRIMSON_FOREST
    [0.16, 0.56, 0.52], // 17: WARPED_FOREST
    [0.38, 0.34, 0.32], // 18: SOUL_SAND_VALLEY
  ];

  const DEFAULT_FOLIAGE_TINTS = [
    [0.45, 0.69, 0.30], // 0: OCEAN
    [0.45, 0.69, 0.30], // 1: BEACH
    [0.47, 0.72, 0.25], // 2: PLAINS
    [0.35, 0.68, 0.24], // 3: FOREST
    [0.50, 0.72, 0.34], // 4: BIRCH_FOREST
    [0.38, 0.56, 0.42], // 5: TAIGA
    [0.68, 0.65, 0.34], // 6: DESERT
    [0.43, 0.64, 0.36], // 7: MOUNTAINS
    [0.45, 0.69, 0.30], // 8: RIVER
    [0.48, 0.60, 0.38], // 9: NETHER
    [0.48, 0.60, 0.38], // 10: THE_END
    [0.19, 0.73, 0.09], // 11: JUNGLE
    [0.42, 0.44, 0.22], // 12: SWAMP
    [0.68, 0.62, 0.24], // 13: SAVANNA
    [0.62, 0.51, 0.28], // 14: BADLANDS
    [0.97, 0.72, 0.82], // 15: CHERRY_GROVE
    [0.64, 0.16, 0.18], // 16: CRIMSON_FOREST
    [0.12, 0.62, 0.56], // 17: WARPED_FOREST
    [0.38, 0.34, 0.32], // 18: SOUL_SAND_VALLEY
  ];

  // Pack RGB [0..1] into 15-bit RGB555 (1..32767); 0 is reserved for untinted (1, 1, 1).
  function packTintRGB555(r, g, b) {
    let r5 = Math.round(r * 31);
    if (r5 < 0) r5 = 0; else if (r5 > 31) r5 = 31;
    let g5 = Math.round(g * 31);
    if (g5 < 0) g5 = 0; else if (g5 > 31) g5 = 31;
    let b5 = Math.round(b * 31);
    if (b5 < 0) b5 = 0; else if (b5 > 31) b5 = 31;
    const v = (b5 << 10) | (g5 << 5) | r5;
    return v === 0 ? 1 : v;
  }

  const SUBMERGED_BIT = 0x800000;

  function packLightTint(pl8, tint15, submerged) {
    return ((submerged ? 1 : 0) << 23) | ((tint15 & 0x7FFF) << 8) | (pl8 & 255);
  }

  // Reusable growable typed buffers to avoid per-chunk GC churn.
  function createFloatBuf(initialCap) {
    return { data: new Float32Array(initialCap), len: 0 };
  }
  function createUint32Buf(initialCap) {
    return { data: new Uint32Array(initialCap), len: 0 };
  }
  function ensureFloatCap(buf, extra) {
    const need = buf.len + extra;
    if (need <= buf.data.length) return;
    let cap = buf.data.length;
    while (cap < need) cap <<= 1;
    const next = new Float32Array(cap);
    next.set(buf.data.subarray(0, buf.len));
    buf.data = next;
  }
  function ensureUint32Cap(buf, extra) {
    const need = buf.len + extra;
    if (need <= buf.data.length) return;
    let cap = buf.data.length;
    while (cap < need) cap <<= 1;
    const next = new Uint32Array(cap);
    next.set(buf.data.subarray(0, buf.len));
    buf.data = next;
  }

  function pushQuadIndices(ibuf, base, rev, flipDiag) {
    ensureUint32Cap(ibuf, 6);
    const d = ibuf.data;
    let o = ibuf.len;
    if (flipDiag) {
      if (rev) {
        d[o++] = base;     d[o++] = base + 3; d[o++] = base + 2;
        d[o++] = base;     d[o++] = base + 2; d[o++] = base + 1;
      } else {
        d[o++] = base;     d[o++] = base + 1; d[o++] = base + 2;
        d[o++] = base;     d[o++] = base + 2; d[o++] = base + 3;
      }
    } else {
      if (rev) {
        d[o++] = base + 1; d[o++] = base;     d[o++] = base + 3;
        d[o++] = base + 1; d[o++] = base + 3; d[o++] = base + 2;
      } else {
        d[o++] = base + 1; d[o++] = base + 2; d[o++] = base + 3;
        d[o++] = base + 1; d[o++] = base + 3; d[o++] = base;
      }
    }
    ibuf.len = o;
  }

  // Scratch buffers reused across buildChunkMesh calls.
  const solidVBuf = createFloatBuf(65536);
  const solidIBuf = createUint32Buf(16384);
  const cutoutVBuf = createFloatBuf(32768);
  const cutoutIBuf = createUint32Buf(8192);
  const transVBuf = createFloatBuf(32768);
  const transIBuf = createUint32Buf(8192);

  let maskCap = 16 * 128;
  let maskA = new Uint32Array(maskCap);
  let maskB = new Uint32Array(maskCap);

  function ensureMaskCap(size) {
    if (size <= maskCap) return;
    maskCap = size;
    maskA = new Uint32Array(maskCap);
    maskB = new Uint32Array(maskCap);
  }

  // Cached per-block classification tables rebuilt automatically if MC.Registry or MC.BLOCKS changes.
  let cachedRegistry = null;
  let cachedBlocks = null;
  let cachedBiomeData = null;
  let cachedTex = null;

  const isOpaqueOccluder = new Uint8Array(256);
  const isSolidGreedy = new Uint8Array(256);
  const isDirectionalBlock = new Uint8Array(256);
  const isCutoutBlock = new Uint8Array(256);
  const isCrossBlock = new Uint8Array(256);
  const isTranslucentBlock = new Uint8Array(256);
  const isFluidBlock = new Uint8Array(256);
  const isSolidWallBlock = new Uint8Array(256);
  const isSlabBlock = new Uint8Array(256);
  const isStairsBlock = new Uint8Array(256);
  const isDoorBlock = new Uint8Array(256);
  const isFenceBlock = new Uint8Array(256);
  const isBedBlock = new Uint8Array(256);
  const isFireBlock = new Uint8Array(256);
  const isPortalBlock = new Uint8Array(256);
  const isEndPortalBlock = new Uint8Array(256);
  const isPaneBlock = new Uint8Array(256);
  const isCarpetBlock = new Uint8Array(256);
  const isRailBlock = new Uint8Array(256);
  const isRedstoneConnect = new Uint8Array(256);
  const isSpecialPassBlock = new Uint8Array(256);
  const blockEmitTable = new Uint8Array(256);
  const faceTexTable = new Int16Array(256 * 6);

  const biomeGrassTint15 = new Uint16Array(32);
  const biomeFoliageTint15 = new Uint16Array(32);
  const biomeTallGrassTint15 = new Uint16Array(32);
  const redstonePowerTint15 = new Uint16Array(16);

  // Precompute redstone dust power level colors (0 = dark maroon, 15 = glowing scarlet)
  for (let p = 0; p < 16; p++) {
    if (p === 0) {
      redstonePowerTint15[p] = packTintRGB555(0.32, 0.02, 0.02);
    } else {
      const t = p / 15.0;
      redstonePowerTint15[p] = packTintRGB555(
        0.46 + 0.54 * t,
        0.04 + 0.16 * t * t,
        0.02 + 0.05 * t * t
      );
    }
  }

  function refreshBiomeTints() {
    const BD = MC.BIOME_DATA || null;
    const plainsDef = (BD && BD[2] && BD[2].grassTint) ? BD[2].grassTint : DEFAULT_GRASS_TINTS[2];
    const pr = plainsDef[0] || 0.57;
    const pg = plainsDef[1] || 0.78;
    const pb = plainsDef[2] || 0.35;

    for (let b = 0; b < 32; b++) {
      const entry = BD && BD[b];
      const gt = (entry && entry.grassTint) ? entry.grassTint : (DEFAULT_GRASS_TINTS[b] || DEFAULT_GRASS_TINTS[2]);
      const ft = (entry && entry.foliageTint) ? entry.foliageTint : (DEFAULT_FOLIAGE_TINTS[b] || DEFAULT_FOLIAGE_TINTS[2]);
      biomeGrassTint15[b] = packTintRGB555(gt[0], gt[1], gt[2]);
      biomeFoliageTint15[b] = packTintRGB555(ft[0], ft[1], ft[2]);

      // Tall grass texture is already pre-colored green; normalize relative to Plains so Desert dries & Taiga cools
      const nr = Math.min(1.0, Math.max(0.50, (gt[0] / pr) * 0.92));
      const ng = Math.min(1.0, Math.max(0.50, (gt[1] / pg) * 0.96));
      const nb = Math.min(1.0, Math.max(0.50, (gt[2] / pb) * 0.92));
      biomeTallGrassTint15[b] = packTintRGB555(nr, ng, nb);
    }
  }

  function refreshTables() {
    const reg = MC.Registry;
    const B = MC.BLOCKS || {};
    const BD = MC.BIOME_DATA || null;
    const T = MC.TEX || null;
    if (reg === cachedRegistry && B === cachedBlocks && BD === cachedBiomeData && T === cachedTex && cachedRegistry !== null) {
      return;
    }
    cachedRegistry = reg || null;
    cachedBlocks = B;
    cachedBiomeData = BD;
    cachedTex = T;

    refreshBiomeTints();

    isOpaqueOccluder.fill(0);
    isSolidGreedy.fill(0);
    isDirectionalBlock.fill(0);
    isCutoutBlock.fill(0);
    isCrossBlock.fill(0);
    isTranslucentBlock.fill(0);
    isFluidBlock.fill(0);
    isSolidWallBlock.fill(0);
    isSlabBlock.fill(0);
    isStairsBlock.fill(0);
    isDoorBlock.fill(0);
    isFenceBlock.fill(0);
    isBedBlock.fill(0);
    isFireBlock.fill(0);
    isPortalBlock.fill(0);
    isEndPortalBlock.fill(0);
    isPaneBlock.fill(0);
    isCarpetBlock.fill(0);
    isRailBlock.fill(0);
    isRedstoneConnect.fill(0);
    isSpecialPassBlock.fill(0);
    blockEmitTable.fill(0);
    faceTexTable.fill(0);

    const WATER = B.WATER !== undefined ? B.WATER : 12;
    const LAVA = B.LAVA !== undefined ? B.LAVA : 13;
    const GLASS = B.GLASS !== undefined ? B.GLASS : 33;
    const ICE = B.ICE !== undefined ? B.ICE : 10;
    const FURNACE = B.FURNACE !== undefined ? B.FURNACE : 29;
    const FURNACE_LIT = B.FURNACE_LIT !== undefined ? B.FURNACE_LIT : 30;
    const CHEST = B.CHEST !== undefined ? B.CHEST : 31;
    const TORCH = B.TORCH !== undefined ? B.TORCH : 32;
    const TNT = B.TNT !== undefined ? B.TNT : 35;
    const CACTUS = B.CACTUS !== undefined ? B.CACTUS : 36;
    const TALL_GRASS = B.TALL_GRASS !== undefined ? B.TALL_GRASS : 37;
    const POPPY = B.POPPY !== undefined ? B.POPPY : 38;
    const DANDELION = B.DANDELION !== undefined ? B.DANDELION : 39;
    const SUGAR_CANE = B.SUGAR_CANE !== undefined ? B.SUGAR_CANE : 40;
    const LADDER = B.LADDER !== undefined ? B.LADDER : 41;
    const OAK_LEAVES = B.OAK_LEAVES !== undefined ? B.OAK_LEAVES : 16;
    const BIRCH_LEAVES = B.BIRCH_LEAVES !== undefined ? B.BIRCH_LEAVES : 19;
    const SPRUCE_LEAVES = B.SPRUCE_LEAVES !== undefined ? B.SPRUCE_LEAVES : 22;
    const GLOWSTONE = B.GLOWSTONE !== undefined ? B.GLOWSTONE : 45;
    const PORTAL = B.PORTAL !== undefined ? B.PORTAL : 46;
    const OAK_DOOR_CLOSED = B.OAK_DOOR_CLOSED !== undefined ? B.OAK_DOOR_CLOSED : 47;
    const OAK_DOOR_OPEN = B.OAK_DOOR_OPEN !== undefined ? B.OAK_DOOR_OPEN : 48;
    const OAK_FENCE = B.OAK_FENCE !== undefined ? B.OAK_FENCE : 49;
    const OAK_SLAB = B.OAK_SLAB !== undefined ? B.OAK_SLAB : 50;
    const COBBLE_SLAB = B.COBBLE_SLAB !== undefined ? B.COBBLE_SLAB : 51;
    const BED = B.BED !== undefined ? B.BED : 52;
    const FIRE = B.FIRE !== undefined ? B.FIRE : 54;

    const OAK_STAIRS = B.OAK_STAIRS !== undefined ? B.OAK_STAIRS : 55;
    const COBBLE_STAIRS = B.COBBLE_STAIRS !== undefined ? B.COBBLE_STAIRS : 56;
    const END_PORTAL_FRAME = B.END_PORTAL_FRAME !== undefined ? B.END_PORTAL_FRAME : 61;
    const END_PORTAL = B.END_PORTAL !== undefined ? B.END_PORTAL : 62;
    const ENCHANTING_TABLE = B.ENCHANTING_TABLE !== undefined ? B.ENCHANTING_TABLE : 63;
    const FARMLAND = B.FARMLAND !== undefined ? B.FARMLAND : 64;
    const WHEAT = B.WHEAT !== undefined ? B.WHEAT : 65;
    const REDSTONE_WIRE = B.REDSTONE_WIRE !== undefined ? B.REDSTONE_WIRE : 66;
    const REDSTONE_TORCH = B.REDSTONE_TORCH !== undefined ? B.REDSTONE_TORCH : 67;
    const LEVER = B.LEVER !== undefined ? B.LEVER : 68;
    const STONE_BUTTON = B.STONE_BUTTON !== undefined ? B.STONE_BUTTON : 69;
    const PRESSURE_PLATE = B.PRESSURE_PLATE !== undefined ? B.PRESSURE_PLATE : 70;
    const REDSTONE_LAMP = B.REDSTONE_LAMP !== undefined ? B.REDSTONE_LAMP : 71;
    const REDSTONE_LAMP_LIT = B.REDSTONE_LAMP_LIT !== undefined ? B.REDSTONE_LAMP_LIT : 72;
    const DRAGON_EGG = B.DRAGON_EGG !== undefined ? B.DRAGON_EGG : 73;

    // Wave 2 blocks (74..99, 190..237)
    const ANVIL = B.ANVIL !== undefined ? B.ANVIL : 74;
    const BREWING_STAND = B.BREWING_STAND !== undefined ? B.BREWING_STAND : 75;
    const NETHER_BRICK = B.NETHER_BRICK !== undefined ? B.NETHER_BRICK : 76;
    const NETHER_WART = B.NETHER_WART !== undefined ? B.NETHER_WART : 77;
    const SOUL_SAND = B.SOUL_SAND !== undefined ? B.SOUL_SAND : 78;
    const STONE_BRICKS = B.STONE_BRICKS !== undefined ? B.STONE_BRICKS : 79;
    const IRON_BARS = B.IRON_BARS !== undefined ? B.IRON_BARS : 80;
    const WITHER_SKULL_BLOCK = B.WITHER_SKULL_BLOCK !== undefined ? B.WITHER_SKULL_BLOCK : 81;
    const RAIL = B.RAIL !== undefined ? B.RAIL : 82;
    const POWERED_RAIL = B.POWERED_RAIL !== undefined ? B.POWERED_RAIL : 83;
    const PISTON = B.PISTON !== undefined ? B.PISTON : 84;
    const STICKY_PISTON = B.STICKY_PISTON !== undefined ? B.STICKY_PISTON : 85;
    const PISTON_HEAD = B.PISTON_HEAD !== undefined ? B.PISTON_HEAD : 86;
    const REPEATER = B.REPEATER !== undefined ? B.REPEATER : 87;
    const ENDER_CHEST = B.ENDER_CHEST !== undefined ? B.ENDER_CHEST : 88;
    const JUKEBOX = B.JUKEBOX !== undefined ? B.JUKEBOX : 89;
    const NOTE_BLOCK = B.NOTE_BLOCK !== undefined ? B.NOTE_BLOCK : 90;
    const LANTERN = B.LANTERN !== undefined ? B.LANTERN : 91;
    const CAMPFIRE = B.CAMPFIRE !== undefined ? B.CAMPFIRE : 92;
    const OAK_TRAPDOOR = B.OAK_TRAPDOOR !== undefined ? B.OAK_TRAPDOOR : 93;
    const OAK_SIGN = B.OAK_SIGN !== undefined ? B.OAK_SIGN : 94;
    const GLASS_PANE = B.GLASS_PANE !== undefined ? B.GLASS_PANE : 95;
    const CARPET = B.CARPET !== undefined ? B.CARPET : 96;
    const LILY_PAD = B.LILY_PAD !== undefined ? B.LILY_PAD : 97;
    const BAMBOO = B.BAMBOO !== undefined ? B.BAMBOO : 98;
    const SOUL_FIRE = B.SOUL_FIRE !== undefined ? B.SOUL_FIRE : 99;
    const JUNGLE_LOG = B.JUNGLE_LOG !== undefined ? B.JUNGLE_LOG : 190;
    const JUNGLE_PLANKS = B.JUNGLE_PLANKS !== undefined ? B.JUNGLE_PLANKS : 191;
    const JUNGLE_LEAVES = B.JUNGLE_LEAVES !== undefined ? B.JUNGLE_LEAVES : 192;
    const MELON = B.MELON !== undefined ? B.MELON : 193;
    const ACACIA_LOG = B.ACACIA_LOG !== undefined ? B.ACACIA_LOG : 194;
    const ACACIA_PLANKS = B.ACACIA_PLANKS !== undefined ? B.ACACIA_PLANKS : 195;
    const ACACIA_LEAVES = B.ACACIA_LEAVES !== undefined ? B.ACACIA_LEAVES : 196;
    const TERRACOTTA = B.TERRACOTTA !== undefined ? B.TERRACOTTA : 197;
    const RED_SAND = B.RED_SAND !== undefined ? B.RED_SAND : 198;
    const CHERRY_LOG = B.CHERRY_LOG !== undefined ? B.CHERRY_LOG : 199;
    const CHERRY_PLANKS = B.CHERRY_PLANKS !== undefined ? B.CHERRY_PLANKS : 200;
    const CHERRY_LEAVES = B.CHERRY_LEAVES !== undefined ? B.CHERRY_LEAVES : 201;
    const SHROOMLIGHT = B.SHROOMLIGHT !== undefined ? B.SHROOMLIGHT : 206;
    const NETHER_BRICK_FENCE = B.NETHER_BRICK_FENCE !== undefined ? B.NETHER_BRICK_FENCE : 230;

    for (let id = 1; id < 256; id++) {
      if (!isBlockId(id)) continue;
      const info = reg && typeof reg.getBlockInfo === 'function' ? reg.getBlockInfo(id) : null;
      const cm = info ? info.customModel : null;

      const isKnownV3Custom = (
        id === OAK_STAIRS || id === COBBLE_STAIRS || id === END_PORTAL_FRAME ||
        id === END_PORTAL || id === ENCHANTING_TABLE || id === FARMLAND ||
        id === WHEAT || id === REDSTONE_WIRE || id === REDSTONE_TORCH ||
        id === LEVER || id === STONE_BUTTON || id === PRESSURE_PLATE ||
        id === REDSTONE_LAMP || id === REDSTONE_LAMP_LIT || id === DRAGON_EGG
      );
      const isKnownW2 = (id >= 74 && id <= 99) || (id >= 190 && id <= 237);
      if (!info && !isKnownV3Custom && !isKnownW2) continue;

      const fluid = !!((info && info.fluid) || id === WATER || id === LAVA);
      const portal = !!((info && info.isPortal) || id === PORTAL);
      const endPortal = !!(cm === 'end_portal' || id === END_PORTAL);
      const pane = !!(cm === 'pane' || id === IRON_BARS || id === GLASS_PANE);
      const translucent = !!((info && info.translucent) || fluid || portal || endPortal || id === GLASS || id === ICE || id === GLASS_PANE);
      const fire = !!((info && info.isFire) || cm === 'fire' || id === FIRE || id === SOUL_FIRE);
      const slab = !!((info && info.isSlab) || id === OAK_SLAB || id === COBBLE_SLAB);
      const stairs = !!(cm === 'stairs' || id === OAK_STAIRS || id === COBBLE_STAIRS);
      const door = !!((info && info.isDoor) || id === OAK_DOOR_CLOSED || id === OAK_DOOR_OPEN);
      const fence = !!((info && info.isFence) || cm === 'fence' || id === OAK_FENCE || id === NETHER_BRICK_FENCE);
      const bed = !!((info && info.isBed) || id === BED);
      const chest = !!(cm === 'chest' || id === CHEST);
      const enchanting = !!(cm === 'enchanting_table' || id === ENCHANTING_TABLE);
      const farmland = !!(cm === 'farmland' || id === FARMLAND);
      const endFrame = !!(cm === 'end_portal_frame' || id === END_PORTAL_FRAME);
      const dragonEgg = !!(cm === 'dragon_egg' || id === DRAGON_EGG);
      const wheat = !!(cm === 'wheat' || id === WHEAT);
      const redstoneWire = !!(cm === 'redstone_wire' || id === REDSTONE_WIRE);
      const redstoneTorch = !!(cm === 'redstone_torch' || id === REDSTONE_TORCH);
      const lever = !!(cm === 'lever' || id === LEVER);
      const button = !!(cm === 'button' || id === STONE_BUTTON);
      const plate = !!(cm === 'pressure_plate' || id === PRESSURE_PLATE);

      // Wave 2 custom non-full models
      const anvil = !!(cm === 'anvil' || id === ANVIL);
      const brewingStand = !!(cm === 'brewing_stand' || id === BREWING_STAND);
      const netherWart = !!(cm === 'nether_wart' || id === NETHER_WART);
      const witherSkull = !!(cm === 'wither_skull' || id === WITHER_SKULL_BLOCK);
      const rail = !!(cm === 'rail' || cm === 'powered_rail' || id === RAIL || id === POWERED_RAIL);
      const piston = !!(cm === 'piston' || cm === 'sticky_piston' || cm === 'piston_head' || id === PISTON || id === STICKY_PISTON || id === PISTON_HEAD);
      const repeater = !!(cm === 'repeater' || id === REPEATER);
      const enderChest = !!(cm === 'ender_chest' || id === ENDER_CHEST);
      const lantern = !!(cm === 'lantern' || id === LANTERN);
      const campfire = !!(cm === 'campfire' || id === CAMPFIRE);
      const trapdoor = !!(cm === 'trapdoor' || id === OAK_TRAPDOOR);
      const sign = !!(cm === 'sign' || id === OAK_SIGN);
      const carpet = !!(cm === 'carpet' || id === CARPET || (id >= 231 && id <= 237));
      const lilyPad = !!(cm === 'lily_pad' || id === LILY_PAD);
      const bamboo = !!(cm === 'bamboo' || id === BAMBOO);

      const cross = !fire && !wheat && !netherWart && !!((info && info.cross) || id === TALL_GRASS || id === POPPY || id === DANDELION || id === SUGAR_CANE);
      const leaves = !!(cm === 'leaves' || id === OAK_LEAVES || id === BIRCH_LEAVES || id === SPRUCE_LEAVES || id === JUNGLE_LEAVES || id === ACACIA_LEAVES || id === CHERRY_LEAVES);
      const cutout = !!((info && info.cutout) || cross || leaves || fire || door || wheat || netherWart || rail || trapdoor || lilyPad || id === IRON_BARS || redstoneWire || redstoneTorch || id === TORCH || id === LADDER);
      const customNonFull = (
        id === CACTUS || slab || stairs || fence || bed || chest ||
        enchanting || farmland || endFrame || dragonEgg || lever || button || plate ||
        anvil || brewingStand || witherSkull || piston || repeater || enderChest ||
        lantern || campfire || sign || carpet || bamboo || pane || cutout
      );

      if (fluid) isFluidBlock[id] = 1;
      if (portal) isPortalBlock[id] = 1;
      if (endPortal) isEndPortalBlock[id] = 1;
      if (pane) isPaneBlock[id] = 1;
      if (carpet) isCarpetBlock[id] = 1;
      if (rail) isRailBlock[id] = 1;
      if (translucent) isTranslucentBlock[id] = 1;
      if (fire) isFireBlock[id] = 1;
      if (slab) isSlabBlock[id] = 1;
      if (stairs) isStairsBlock[id] = 1;
      if (door) isDoorBlock[id] = 1;
      if (fence) isFenceBlock[id] = 1;
      if (bed) isBedBlock[id] = 1;
      if (cross) isCrossBlock[id] = 1;
      if (cutout) isCutoutBlock[id] = 1;
      if ((info && info.directional) || id === FURNACE || id === FURNACE_LIT) {
        isDirectionalBlock[id] = 1;
      }

      if (redstoneWire || redstoneTorch || lever || button || plate ||
          repeater || id === PISTON || id === STICKY_PISTON || id === POWERED_RAIL ||
          id === NOTE_BLOCK || trapdoor ||
          id === REDSTONE_LAMP || id === REDSTONE_LAMP_LIT || door || id === TNT) {
        isRedstoneConnect[id] = 1;
      }

      if (customNonFull && !endPortal) {
        isSpecialPassBlock[id] = 1;
      }

      let emit = (info && info.light) ? (info.light & 15) : 0;
      if (id === GLOWSTONE || id === LAVA || id === FIRE || id === REDSTONE_LAMP_LIT || endPortal || id === SHROOMLIGHT || lantern || campfire) emit = 15;
      else if (id === TORCH && emit < 14) emit = 14;
      else if (id === FURNACE_LIT && emit < 13) emit = 13;
      else if (portal && emit < 11) emit = 11;
      else if (id === SOUL_FIRE && emit < 10) emit = 10;
      else if ((enchanting || redstoneTorch || enderChest) && emit < 7) emit = 7;
      else if (dragonEgg && emit < 4) emit = 4;
      else if (brewingStand && emit < 1) emit = 1;
      blockEmitTable[id] = emit;

      const isKnownW2Opaque = (
        id === NETHER_BRICK || id === SOUL_SAND || id === STONE_BRICKS ||
        id === JUKEBOX || id === NOTE_BLOCK ||
        id === JUNGLE_LOG || id === JUNGLE_PLANKS || id === MELON ||
        id === ACACIA_LOG || id === ACACIA_PLANKS || id === TERRACOTTA ||
        id === RED_SAND || id === CHERRY_LOG || id === CHERRY_PLANKS ||
        (id >= 202 && id <= 229)
      );

      // Full 1x1x1 opaque blocks occlude neighbors and go through greedy Pass 1
      if (((info && info.opaque) || id === REDSTONE_LAMP || id === REDSTONE_LAMP_LIT || isKnownW2Opaque) && !translucent && !customNonFull) {
        isOpaqueOccluder[id] = 1;
        isSolidGreedy[id] = 1;
      }

      if (((info && info.solid && !info.climbable) || isKnownW2Opaque) && id !== LADDER && !customNonFull) {
        isSolidWallBlock[id] = 1;
      }

      for (let f = 0; f < 6; f++) {
        let tex = 0;
        if (info && reg && typeof reg.getFaceTex === 'function') {
          tex = reg.getFaceTex(id, f);
        } else if (info && info.faces && info.faces[f] !== undefined) {
          tex = info.faces[f];
        } else {
          // Graceful fallback texture layers when registry doesn't define v3/Wave 2 IDs yet
          if (id === OAK_STAIRS) tex = 17;
          else if (id === COBBLE_STAIRS) tex = 4;
          else if (id === END_PORTAL_FRAME) tex = f === 0 ? 78 : (f === 1 ? 77 : 79);
          else if (id === END_PORTAL) tex = 81;
          else if (id === ENCHANTING_TABLE) tex = f === 0 ? 82 : (f === 1 ? 84 : 83);
          else if (id === FARMLAND) tex = f === 0 ? 85 : 2;
          else if (id === WHEAT) tex = 87;
          else if (id === REDSTONE_WIRE) tex = 91;
          else if (id === REDSTONE_TORCH) tex = 93;
          else if (id === LEVER) tex = 95;
          else if (id === STONE_BUTTON) tex = 3;
          else if (id === PRESSURE_PLATE) tex = 3;
          else if (id === REDSTONE_LAMP) tex = 96;
          else if (id === REDSTONE_LAMP_LIT) tex = 97;
          else if (id === DRAGON_EGG) tex = 98;
          else if (id === ANVIL) tex = f === 0 ? 103 : 104;
          else if (id === BREWING_STAND) tex = f <= 1 ? 105 : 106;
          else if (id === NETHER_BRICK) tex = 107;
          else if (id === NETHER_WART) tex = 108;
          else if (id === SOUL_SAND) tex = 112;
          else if (id === STONE_BRICKS) tex = 113;
          else if (id === IRON_BARS) tex = 117;
          else if (id === WITHER_SKULL_BLOCK) tex = f === 4 ? 118 : 119;
          else if (id === RAIL) tex = 120;
          else if (id === POWERED_RAIL) tex = 122;
          else if (id === PISTON) tex = f === 0 ? 124 : (f === 1 ? 127 : 126);
          else if (id === STICKY_PISTON) tex = f === 0 ? 125 : (f === 1 ? 127 : 126);
          else if (id === PISTON_HEAD) tex = 124;
          else if (id === REPEATER) tex = f === 0 ? 129 : 3;
          else if (id === ENDER_CHEST) tex = f <= 1 ? 133 : (f === 4 ? 131 : 132);
          else if (id === JUKEBOX) tex = f === 0 ? 134 : 135;
          else if (id === NOTE_BLOCK) tex = 136;
          else if (id === LANTERN) tex = f <= 1 ? 138 : 137;
          else if (id === CAMPFIRE) tex = 139;
          else if (id === OAK_TRAPDOOR) tex = 142;
          else if (id === OAK_SIGN) tex = 143;
          else if (id === GLASS_PANE) tex = 42;
          else if (id === CARPET) tex = 54;
          else if (id === LILY_PAD) tex = 144;
          else if (id === BAMBOO) tex = 145;
          else if (id === SOUL_FIRE) tex = 147;
          else if (id === JUNGLE_LOG) tex = f <= 1 ? 149 : 148;
          else if (id === JUNGLE_PLANKS) tex = 150;
          else if (id === JUNGLE_LEAVES) tex = 151;
          else if (id === MELON) tex = f <= 1 ? 153 : 152;
          else if (id === ACACIA_LOG) tex = f <= 1 ? 155 : 154;
          else if (id === ACACIA_PLANKS) tex = 156;
          else if (id === ACACIA_LEAVES) tex = 157;
          else if (id === TERRACOTTA) tex = 158;
          else if (id === RED_SAND) tex = 166;
          else if (id === CHERRY_LOG) tex = f <= 1 ? 168 : 167;
          else if (id === CHERRY_PLANKS) tex = 169;
          else if (id === CHERRY_LEAVES) tex = 170;
          else if (id === 202) tex = f === 0 ? 171 : (f === 1 ? 65 : 172); // CRIMSON_NYLIUM
          else if (id === 203) tex = f <= 1 ? 174 : 173; // CRIMSON_STEM
          else if (id === 204) tex = 175; // CRIMSON_PLANKS
          else if (id === 205) tex = 176; // CRIMSON_WART_BLOCK
          else if (id === 206) tex = 177; // SHROOMLIGHT
          else if (id === 207) tex = f === 0 ? 178 : (f === 1 ? 65 : 179); // WARPED_NYLIUM
          else if (id === 208) tex = f <= 1 ? 181 : 180; // WARPED_STEM
          else if (id === 209) tex = 182; // WARPED_PLANKS
          else if (id === 210) tex = 183; // WARPED_WART_BLOCK
          else if (id === 211) tex = f <= 1 ? 185 : 184; // BASALT
          else if (id >= 212 && id <= 218) tex = 186 + (id - 212); // WOOL_RED..WOOL_CYAN
          else if (id >= 219 && id <= 226) tex = 193 + (id - 219); // CONCRETE_WHITE..CONCRETE_CYAN
          else if (id === 227) tex = 201; // GOLD_BLOCK
          else if (id === 228) tex = 202; // IRON_BLOCK
          else if (id === 229) tex = 203; // DIAMOND_BLOCK
          else if (id === NETHER_BRICK_FENCE) tex = 107;
          else if (id >= 231 && id <= 237) tex = 186 + (id - 231); // CARPET_RED..CARPET_CYAN
        }
        faceTexTable[id * 6 + f] = tex | 0;
      }
    }
  }

  function calcAO(s1, s2, c) {
    return (s1 && s2) ? 0 : (3 - (s1 + s2 + c));
  }

  function emitLitQuad9(vbuf, ibuf, face, x0, y0, z0, x1, y1, z1, x2, y2, z2, x3, y3, z3, u0, v0, u1, v1, u2, v2, u3, v3, tex, a0, a1, a2, a3, l0, l1, l2, l3) {
    const base = (vbuf.len / 9) | 0;
    ensureFloatCap(vbuf, 36);
    const d = vbuf.data;
    let o = vbuf.len;
    const dir = face.dir;
    d[o++] = x0; d[o++] = y0; d[o++] = z0; d[o++] = u0; d[o++] = v0; d[o++] = tex; d[o++] = dir; d[o++] = a0; d[o++] = l0;
    d[o++] = x1; d[o++] = y1; d[o++] = z1; d[o++] = u1; d[o++] = v1; d[o++] = tex; d[o++] = dir; d[o++] = a1; d[o++] = l1;
    d[o++] = x2; d[o++] = y2; d[o++] = z2; d[o++] = u2; d[o++] = v2; d[o++] = tex; d[o++] = dir; d[o++] = a2; d[o++] = l2;
    d[o++] = x3; d[o++] = y3; d[o++] = z3; d[o++] = u3; d[o++] = v3; d[o++] = tex; d[o++] = dir; d[o++] = a3; d[o++] = l3;
    vbuf.len = o;

    // Diagonal flip tie-breaking: AO sum first, then light sum when AO sums tie
    const ao02 = a0 + a2;
    const ao13 = a1 + a3;
    let flipDiag;
    if (Math.abs(ao02 - ao13) > 1e-5) {
      flipDiag = ao02 > ao13;
    } else {
      const ls0 = ((l0 & 240) >> 4) + (l0 & 15);
      const ls1 = ((l1 & 240) >> 4) + (l1 & 15);
      const ls2 = ((l2 & 240) >> 4) + (l2 & 15);
      const ls3 = ((l3 & 240) >> 4) + (l3 & 15);
      flipDiag = (ls0 + ls2) > (ls1 + ls3);
    }
    pushQuadIndices(ibuf, base, face.rev, flipDiag);
  }

  function emitBoxFace9(vbuf, ibuf, f, x0, y0, z0, x1, y1, z1, uMin, uMax, vTop, vBot, tex, a0, a1, a2, a3, l0, l1, l2, l3) {
    const face = FACES[f];
    if (f === 0) {
      // +Y: P0=(x0,y1,z0), P1=(x1,y1,z0), P2=(x1,y1,z1), P3=(x0,y1,z1)
      emitLitQuad9(vbuf, ibuf, face,
        x0, y1, z0, x1, y1, z0, x1, y1, z1, x0, y1, z1,
        uMin, vTop, uMax, vTop, uMax, vBot, uMin, vBot,
        tex, a0, a1, a2, a3, l0, l1, l2, l3);
    } else if (f === 1) {
      // -Y: P0=(x0,y0,z0), P1=(x1,y0,z0), P2=(x1,y0,z1), P3=(x0,y0,z1)
      emitLitQuad9(vbuf, ibuf, face,
        x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1,
        uMin, vTop, uMax, vTop, uMax, vBot, uMin, vBot,
        tex, a0, a1, a2, a3, l0, l1, l2, l3);
    } else if (f === 2) {
      // +X: u=Z, v=Y, flipU=true; vTop at y1 (top), vBot at y0 (bottom)
      emitLitQuad9(vbuf, ibuf, face,
        x1, y0, z0, x1, y0, z1, x1, y1, z1, x1, y1, z0,
        uMax, vBot, uMin, vBot, uMin, vTop, uMax, vTop,
        tex, a0, a1, a2, a3, l0, l1, l2, l3);
    } else if (f === 3) {
      // -X: u=Z, v=Y, flipU=false; vTop at y1 (top), vBot at y0 (bottom)
      emitLitQuad9(vbuf, ibuf, face,
        x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y1, z0,
        uMin, vBot, uMax, vBot, uMax, vTop, uMin, vTop,
        tex, a0, a1, a2, a3, l0, l1, l2, l3);
    } else if (f === 4) {
      // +Z: u=X, v=Y, flipU=false; vTop at y1 (top), vBot at y0 (bottom)
      emitLitQuad9(vbuf, ibuf, face,
        x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1,
        uMin, vBot, uMax, vBot, uMax, vTop, uMin, vTop,
        tex, a0, a1, a2, a3, l0, l1, l2, l3);
    } else {
      // -Z: u=X, v=Y, flipU=true; vTop at y1 (top), vBot at y0 (bottom)
      emitLitQuad9(vbuf, ibuf, face,
        x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0,
        uMax, vBot, uMin, vBot, uMin, vTop, uMax, vTop,
        tex, a0, a1, a2, a3, l0, l1, l2, l3);
    }
  }

  // Emit a sheared/tilted rectangular post (used for wall-mounted torches and angled lever handles)
  function emitTiltedPost9(vbuf, ibuf, bx, by, bz, tx, ty, tz, halfW, tex, uMin, uMax, vSideTop, vSideBot, vCapTop, vCapBot, pl, emitBottom) {
    // Base ring (4 corners at y=by) and Top ring (4 corners at y=ty), sheared by (tx-bx, tz-bz)
    const b0x = bx - halfW, b0z = bz - halfW;
    const b1x = bx + halfW, b1z = bz - halfW;
    const b2x = bx + halfW, b2z = bz + halfW;
    const b3x = bx - halfW, b3z = bz + halfW;

    const t0x = tx - halfW, t0z = tz - halfW;
    const t1x = tx + halfW, t1z = tz - halfW;
    const t2x = tx + halfW, t2z = tz + halfW;
    const t3x = tx - halfW, t3z = tz + halfW;

    // Top cap (+Y, rev=true)
    emitLitQuad9(vbuf, ibuf, FACES[0],
      t0x, ty, t0z, t1x, ty, t1z, t2x, ty, t2z, t3x, ty, t3z,
      uMin, vCapTop, uMax, vCapTop, uMax, vCapBot, uMin, vCapBot,
      tex, 1.0, 1.0, 1.0, 1.0, pl, pl, pl, pl);

    if (emitBottom) {
      emitLitQuad9(vbuf, ibuf, FACES[1],
        b0x, by, b0z, b1x, by, b1z, b2x, by, b2z, b3x, by, b3z,
        uMin, vCapTop, uMax, vCapTop, uMax, vCapBot, uMin, vCapBot,
        tex, 0.85, 0.85, 0.85, 0.85, pl, pl, pl, pl);
    }

    // +X side (rev=true): b1->b2->t2->t1
    emitLitQuad9(vbuf, ibuf, FACES[2],
      b1x, by, b1z, b2x, by, b2z, t2x, ty, t2z, t1x, ty, t1z,
      uMax, vSideBot, uMin, vSideBot, uMin, vSideTop, uMax, vSideTop,
      tex, 1.0, 1.0, 1.0, 1.0, pl, pl, pl, pl);

    // -X side (rev=false): b0->b3->t3->t0
    emitLitQuad9(vbuf, ibuf, FACES[3],
      b0x, by, b0z, b3x, by, b3z, t3x, ty, t3z, t0x, ty, t0z,
      uMin, vSideBot, uMax, vSideBot, uMax, vSideTop, uMin, vSideTop,
      tex, 1.0, 1.0, 1.0, 1.0, pl, pl, pl, pl);

    // +Z side (rev=false): b3->b2->t2->t3
    emitLitQuad9(vbuf, ibuf, FACES[4],
      b3x, by, b3z, b2x, by, b2z, t2x, ty, t2z, t3x, ty, t3z,
      uMin, vSideBot, uMax, vSideBot, uMax, vSideTop, uMin, vSideTop,
      tex, 1.0, 1.0, 1.0, 1.0, pl, pl, pl, pl);

    // -Z side (rev=true): b0->b1->t1->t0
    emitLitQuad9(vbuf, ibuf, FACES[5],
      b0x, by, b0z, b1x, by, b1z, t1x, ty, t1z, t0x, ty, t0z,
      uMax, vSideBot, uMin, vSideBot, uMin, vSideTop, uMax, vSideTop,
      tex, 1.0, 1.0, 1.0, 1.0, pl, pl, pl, pl);
  }

  function emitTransQuad8(vbuf, ibuf, face, x0, y0, z0, x1, y1, z1, x2, y2, z2, x3, y3, z3, u0, v0, u1, v1, u2, v2, u3, v3, tex, topFlag, l0, l1, l2, l3) {
    const base = (vbuf.len / 8) | 0;
    ensureFloatCap(vbuf, 32);
    const d = vbuf.data;
    let o = vbuf.len;
    d[o++] = x0; d[o++] = y0; d[o++] = z0; d[o++] = u0; d[o++] = v0; d[o++] = tex; d[o++] = topFlag; d[o++] = l0;
    d[o++] = x1; d[o++] = y1; d[o++] = z1; d[o++] = u1; d[o++] = v1; d[o++] = tex; d[o++] = topFlag; d[o++] = l1;
    d[o++] = x2; d[o++] = y2; d[o++] = z2; d[o++] = u2; d[o++] = v2; d[o++] = tex; d[o++] = topFlag; d[o++] = l2;
    d[o++] = x3; d[o++] = y3; d[o++] = z3; d[o++] = u3; d[o++] = v3; d[o++] = tex; d[o++] = topFlag; d[o++] = l3;
    vbuf.len = o;
    const s0 = (l0 >> 4) + (l0 & 15);
    const s1 = (l1 >> 4) + (l1 & 15);
    const s2 = (l2 >> 4) + (l2 & 15);
    const s3 = (l3 >> 4) + (l3 & 15);
    pushQuadIndices(ibuf, base, face.rev, s0 + s2 > s1 + s3);
  }

  function emitTransBoxFace8(vbuf, ibuf, f, x0, y0, z0, x1, y1, z1, uMin, uMax, vTop, vBot, tex, topFlag, pl) {
    const face = FACES[f];
    if (f === 0) {
      emitTransQuad8(vbuf, ibuf, face,
        x0, y1, z0, x1, y1, z0, x1, y1, z1, x0, y1, z1,
        uMin, vTop, uMax, vTop, uMax, vBot, uMin, vBot,
        tex, topFlag, pl, pl, pl, pl);
    } else if (f === 1) {
      emitTransQuad8(vbuf, ibuf, face,
        x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1,
        uMin, vTop, uMax, vTop, uMax, vBot, uMin, vBot,
        tex, topFlag, pl, pl, pl, pl);
    } else if (f === 2) {
      emitTransQuad8(vbuf, ibuf, face,
        x1, y0, z0, x1, y0, z1, x1, y1, z1, x1, y1, z0,
        uMax, vBot, uMin, vBot, uMin, vTop, uMax, vTop,
        tex, topFlag, pl, pl, pl, pl);
    } else if (f === 3) {
      emitTransQuad8(vbuf, ibuf, face,
        x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y1, z0,
        uMin, vBot, uMax, vBot, uMax, vTop, uMin, vTop,
        tex, topFlag, pl, pl, pl, pl);
    } else if (f === 4) {
      emitTransQuad8(vbuf, ibuf, face,
        x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1,
        uMin, vBot, uMax, vBot, uMax, vTop, uMin, vTop,
        tex, topFlag, pl, pl, pl, pl);
    } else {
      emitTransQuad8(vbuf, ibuf, face,
        x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0,
        uMax, vBot, uMin, vBot, uMin, vTop, uMax, vTop,
        tex, topFlag, pl, pl, pl, pl);
    }
  }

  function maxPackedLight(a, b) {
    const s = Math.max((a >> 4) & 15, (b >> 4) & 15);
    const bl = Math.max(a & 15, b & 15);
    return (s << 4) | bl;
  }

  function buildChunkMesh(world, chunk, options) {
    refreshTables();

    const smoothLighting = (options && options.smoothLighting !== undefined)
      ? !!options.smoothLighting
      : (MC.Mesher && MC.Mesher.smoothLighting !== undefined ? !!MC.Mesher.smoothLighting : true);

    const CONST = MC.CONST || {};
    const CHUNK_Y = CONST.CHUNK_Y || 128;
    const B = MC.BLOCKS || {};
    const T = MC.TEX || {};

    const GRASS = B.GRASS !== undefined ? B.GRASS : 1;
    const DIRT = B.DIRT !== undefined ? B.DIRT : 2;
    const BEDROCK = B.BEDROCK !== undefined ? B.BEDROCK : 11;
    const WATER = B.WATER !== undefined ? B.WATER : 12;
    const LAVA = B.LAVA !== undefined ? B.LAVA : 13;
    const OAK_LEAVES = B.OAK_LEAVES !== undefined ? B.OAK_LEAVES : 16;
    const FURNACE = B.FURNACE !== undefined ? B.FURNACE : 29;
    const FURNACE_LIT = B.FURNACE_LIT !== undefined ? B.FURNACE_LIT : 30;
    const CHEST = B.CHEST !== undefined ? B.CHEST : 31;
    const TORCH = B.TORCH !== undefined ? B.TORCH : 32;
    const CACTUS = B.CACTUS !== undefined ? B.CACTUS : 36;
    const TALL_GRASS = B.TALL_GRASS !== undefined ? B.TALL_GRASS : 37;
    const LADDER = B.LADDER !== undefined ? B.LADDER : 41;
    const OBSIDIAN = B.OBSIDIAN !== undefined ? B.OBSIDIAN : 43;
    const PORTAL = B.PORTAL !== undefined ? B.PORTAL : 46;
    const OAK_DOOR_OPEN = B.OAK_DOOR_OPEN !== undefined ? B.OAK_DOOR_OPEN : 48;
    const END_PORTAL_FRAME = B.END_PORTAL_FRAME !== undefined ? B.END_PORTAL_FRAME : 61;
    const END_PORTAL = B.END_PORTAL !== undefined ? B.END_PORTAL : 62;
    const ENCHANTING_TABLE = B.ENCHANTING_TABLE !== undefined ? B.ENCHANTING_TABLE : 63;
    const FARMLAND = B.FARMLAND !== undefined ? B.FARMLAND : 64;
    const WHEAT = B.WHEAT !== undefined ? B.WHEAT : 65;
    const REDSTONE_WIRE = B.REDSTONE_WIRE !== undefined ? B.REDSTONE_WIRE : 66;
    const REDSTONE_TORCH = B.REDSTONE_TORCH !== undefined ? B.REDSTONE_TORCH : 67;
    const LEVER = B.LEVER !== undefined ? B.LEVER : 68;
    const STONE_BUTTON = B.STONE_BUTTON !== undefined ? B.STONE_BUTTON : 69;
    const PRESSURE_PLATE = B.PRESSURE_PLATE !== undefined ? B.PRESSURE_PLATE : 70;
    const DRAGON_EGG = B.DRAGON_EGG !== undefined ? B.DRAGON_EGG : 73;

    // Wave 2 block IDs
    const GLASS = B.GLASS !== undefined ? B.GLASS : 33;
    const ICE = B.ICE !== undefined ? B.ICE : 10;
    const ANVIL = B.ANVIL !== undefined ? B.ANVIL : 74;
    const BREWING_STAND = B.BREWING_STAND !== undefined ? B.BREWING_STAND : 75;
    const NETHER_WART = B.NETHER_WART !== undefined ? B.NETHER_WART : 77;
    const STONE_BRICKS = B.STONE_BRICKS !== undefined ? B.STONE_BRICKS : 79;
    const IRON_BARS = B.IRON_BARS !== undefined ? B.IRON_BARS : 80;
    const WITHER_SKULL_BLOCK = B.WITHER_SKULL_BLOCK !== undefined ? B.WITHER_SKULL_BLOCK : 81;
    const RAIL = B.RAIL !== undefined ? B.RAIL : 82;
    const POWERED_RAIL = B.POWERED_RAIL !== undefined ? B.POWERED_RAIL : 83;
    const PISTON = B.PISTON !== undefined ? B.PISTON : 84;
    const STICKY_PISTON = B.STICKY_PISTON !== undefined ? B.STICKY_PISTON : 85;
    const PISTON_HEAD = B.PISTON_HEAD !== undefined ? B.PISTON_HEAD : 86;
    const REPEATER = B.REPEATER !== undefined ? B.REPEATER : 87;
    const ENDER_CHEST = B.ENDER_CHEST !== undefined ? B.ENDER_CHEST : 88;
    const JUKEBOX = B.JUKEBOX !== undefined ? B.JUKEBOX : 89;
    const NOTE_BLOCK = B.NOTE_BLOCK !== undefined ? B.NOTE_BLOCK : 90;
    const LANTERN = B.LANTERN !== undefined ? B.LANTERN : 91;
    const CAMPFIRE = B.CAMPFIRE !== undefined ? B.CAMPFIRE : 92;
    const OAK_TRAPDOOR = B.OAK_TRAPDOOR !== undefined ? B.OAK_TRAPDOOR : 93;
    const OAK_SIGN = B.OAK_SIGN !== undefined ? B.OAK_SIGN : 94;
    const GLASS_PANE = B.GLASS_PANE !== undefined ? B.GLASS_PANE : 95;
    const LILY_PAD = B.LILY_PAD !== undefined ? B.LILY_PAD : 97;
    const BAMBOO = B.BAMBOO !== undefined ? B.BAMBOO : 98;
    const SOUL_FIRE = B.SOUL_FIRE !== undefined ? B.SOUL_FIRE : 99;
    const JUNGLE_LEAVES = B.JUNGLE_LEAVES !== undefined ? B.JUNGLE_LEAVES : 192;
    const ACACIA_LEAVES = B.ACACIA_LEAVES !== undefined ? B.ACACIA_LEAVES : 196;
    const TERRACOTTA = B.TERRACOTTA !== undefined ? B.TERRACOTTA : 197;
    const CHERRY_LEAVES = B.CHERRY_LEAVES !== undefined ? B.CHERRY_LEAVES : 201;

    const hasGrayGrassTop = T.GRASS_TOP_GRAY !== undefined;
    const hasGrassSideOverlay = T.GRASS_SIDE_OVERLAY !== undefined;
    const hasGrayOakLeaves = T.LEAVES_OAK_GRAY !== undefined;
    const TEX_GRASS_TOP_GRAY = hasGrayGrassTop ? T.GRASS_TOP_GRAY : 0;
    const TEX_GRASS_SIDE_OVERLAY = hasGrassSideOverlay ? T.GRASS_SIDE_OVERLAY : 100;
    const TEX_LEAVES_OAK_GRAY = hasGrayOakLeaves ? T.LEAVES_OAK_GRAY : 18;
    const TEX_CHEST_LATCH = T.CHEST_LATCH !== undefined ? T.CHEST_LATCH : 38;
    const TEX_END_FRAME_TOP = T.END_PORTAL_FRAME_TOP !== undefined ? T.END_PORTAL_FRAME_TOP : 78;
    const TEX_END_FRAME_SIDE = T.END_PORTAL_FRAME_SIDE !== undefined ? T.END_PORTAL_FRAME_SIDE : 79;
    const TEX_END_EYE = T.END_PORTAL_EYE !== undefined ? T.END_PORTAL_EYE : 80;
    const TEX_END_PORTAL = T.END_PORTAL_STARFIELD !== undefined ? T.END_PORTAL_STARFIELD : 81;
    const TEX_END_STONE = T.END_STONE !== undefined ? T.END_STONE : 77;
    const TEX_ENCH_TOP = T.ENCHANTING_TOP !== undefined ? T.ENCHANTING_TOP : 82;
    const TEX_ENCH_SIDE = T.ENCHANTING_SIDE !== undefined ? T.ENCHANTING_SIDE : 83;
    const TEX_ENCH_BOT = T.ENCHANTING_BOTTOM !== undefined ? T.ENCHANTING_BOTTOM : 84;
    const TEX_FARM_DRY = T.FARMLAND_DRY !== undefined ? T.FARMLAND_DRY : 85;
    const TEX_FARM_WET = T.FARMLAND_WET !== undefined ? T.FARMLAND_WET : 86;
    const TEX_WHEAT_0 = T.WHEAT_0 !== undefined ? T.WHEAT_0 : 87;
    const TEX_RS_DOT = T.REDSTONE_WIRE_DOT !== undefined ? T.REDSTONE_WIRE_DOT : 91;
    const TEX_RS_LINE = T.REDSTONE_WIRE_LINE !== undefined ? T.REDSTONE_WIRE_LINE : 92;
    const TEX_RS_TORCH_ON = T.REDSTONE_TORCH_ON !== undefined ? T.REDSTONE_TORCH_ON : 93;
    const TEX_RS_TORCH_OFF = T.REDSTONE_TORCH_OFF !== undefined ? T.REDSTONE_TORCH_OFF : 94;
    const TEX_LEVER_BASE = T.LEVER_BASE !== undefined ? T.LEVER_BASE : 4;
    const TEX_DRAGON_EGG = T.DRAGON_EGG !== undefined ? T.DRAGON_EGG : 98;
    const TEX_OAK_PLANKS = T.OAK_PLANKS !== undefined ? T.OAK_PLANKS : 17;
    const TEX_STONE = T.STONE !== undefined ? T.STONE : 3;
    const TEX_DIRT = T.DIRT !== undefined ? T.DIRT : 2;
    const TEX_ICE = T.ICE !== undefined ? T.ICE : 11;
    const TEX_GLASS = T.GLASS !== undefined ? T.GLASS : 42;

    // Wave 2 texture layer indices (Section 4.4)
    const TEX_ANVIL_TOP = T.ANVIL_TOP !== undefined ? T.ANVIL_TOP : 103;
    const TEX_ANVIL_SIDE = T.ANVIL_SIDE !== undefined ? T.ANVIL_SIDE : 104;
    const TEX_BREWING_BASE = T.BREWING_BASE !== undefined ? T.BREWING_BASE : 105;
    const TEX_BREWING_STAND = T.BREWING_STAND !== undefined ? T.BREWING_STAND : 106;
    const TEX_NETHER_WART = [
      T.NETHER_WART_0 !== undefined ? T.NETHER_WART_0 : 108,
      T.NETHER_WART_1 !== undefined ? T.NETHER_WART_1 : 109,
      T.NETHER_WART_2 !== undefined ? T.NETHER_WART_2 : 110,
      T.NETHER_WART_3 !== undefined ? T.NETHER_WART_3 : 111,
    ];
    const TEX_STONE_BRICKS = [
      T.STONE_BRICKS !== undefined ? T.STONE_BRICKS : 113,
      T.STONE_BRICKS_MOSSY !== undefined ? T.STONE_BRICKS_MOSSY : 114,
      T.STONE_BRICKS_CRACKED !== undefined ? T.STONE_BRICKS_CRACKED : 115,
      T.STONE_BRICKS_CHISELED !== undefined ? T.STONE_BRICKS_CHISELED : 116,
    ];
    const TEX_IRON_BARS = T.IRON_BARS !== undefined ? T.IRON_BARS : 117;
    const TEX_WITHER_SKULL_FRONT = T.WITHER_SKULL_FRONT !== undefined ? T.WITHER_SKULL_FRONT : 118;
    const TEX_WITHER_SKULL_SIDE = T.WITHER_SKULL_SIDE !== undefined ? T.WITHER_SKULL_SIDE : 119;
    const TEX_RAIL_STRAIGHT = T.RAIL_STRAIGHT !== undefined ? T.RAIL_STRAIGHT : 120;
    const TEX_RAIL_CURVED = T.RAIL_CURVED !== undefined ? T.RAIL_CURVED : 121;
    const TEX_POWERED_RAIL_OFF = T.POWERED_RAIL_OFF !== undefined ? T.POWERED_RAIL_OFF : 122;
    const TEX_POWERED_RAIL_ON = T.POWERED_RAIL_ON !== undefined ? T.POWERED_RAIL_ON : 123;
    const TEX_PISTON_TOP = T.PISTON_TOP !== undefined ? T.PISTON_TOP : 124;
    const TEX_PISTON_TOP_STICKY = T.PISTON_TOP_STICKY !== undefined ? T.PISTON_TOP_STICKY : 125;
    const TEX_PISTON_SIDE = T.PISTON_SIDE !== undefined ? T.PISTON_SIDE : 126;
    const TEX_PISTON_BOTTOM = T.PISTON_BOTTOM !== undefined ? T.PISTON_BOTTOM : 127;
    const TEX_PISTON_INNER = T.PISTON_INNER !== undefined ? T.PISTON_INNER : 128;
    const TEX_REPEATER_OFF = T.REPEATER_OFF !== undefined ? T.REPEATER_OFF : 129;
    const TEX_REPEATER_ON = T.REPEATER_ON !== undefined ? T.REPEATER_ON : 130;
    const TEX_ENDER_CHEST_FRONT = T.ENDER_CHEST_FRONT !== undefined ? T.ENDER_CHEST_FRONT : 131;
    const TEX_ENDER_CHEST_SIDE = T.ENDER_CHEST_SIDE !== undefined ? T.ENDER_CHEST_SIDE : 132;
    const TEX_ENDER_CHEST_TOP = T.ENDER_CHEST_TOP !== undefined ? T.ENDER_CHEST_TOP : 133;
    const TEX_JUKEBOX_TOP = T.JUKEBOX_TOP !== undefined ? T.JUKEBOX_TOP : 134;
    const TEX_JUKEBOX_SIDE = T.JUKEBOX_SIDE !== undefined ? T.JUKEBOX_SIDE : 135;
    const TEX_NOTE_BLOCK = T.NOTE_BLOCK !== undefined ? T.NOTE_BLOCK : 136;
    const TEX_LANTERN_SIDE = T.LANTERN_SIDE !== undefined ? T.LANTERN_SIDE : 137;
    const TEX_LANTERN_TOP = T.LANTERN_TOP !== undefined ? T.LANTERN_TOP : 138;
    const TEX_CAMPFIRE_LOG = T.CAMPFIRE_LOG !== undefined ? T.CAMPFIRE_LOG : 139;
    const TEX_CAMPFIRE_FIRE = T.CAMPFIRE_FIRE !== undefined ? T.CAMPFIRE_FIRE : 140;
    const TEX_CAMPFIRE_ASH = T.CAMPFIRE_ASH !== undefined ? T.CAMPFIRE_ASH : 141;
    const TEX_OAK_TRAPDOOR = T.OAK_TRAPDOOR !== undefined ? T.OAK_TRAPDOOR : 142;
    const TEX_OAK_SIGN = T.OAK_SIGN !== undefined ? T.OAK_SIGN : 143;
    const TEX_LILY_PAD = T.LILY_PAD !== undefined ? T.LILY_PAD : 144;
    const TEX_BAMBOO_STALK = T.BAMBOO_STALK !== undefined ? T.BAMBOO_STALK : 145;
    const TEX_BAMBOO_LEAVES = T.BAMBOO_LEAVES !== undefined ? T.BAMBOO_LEAVES : 146;
    const TEX_SOUL_FIRE = T.SOUL_FIRE !== undefined ? T.SOUL_FIRE : 147;
    const TEX_JUNGLE_LEAVES_GRAY = T.JUNGLE_LEAVES_GRAY !== undefined ? T.JUNGLE_LEAVES_GRAY : 151;
    const TEX_ACACIA_LEAVES_GRAY = T.ACACIA_LEAVES_GRAY !== undefined ? T.ACACIA_LEAVES_GRAY : 157;
    const TEX_TERRACOTTA = [
      T.TERRACOTTA_0 !== undefined ? T.TERRACOTTA_0 : 158,
      T.TERRACOTTA_1 !== undefined ? T.TERRACOTTA_1 : 159,
      T.TERRACOTTA_2 !== undefined ? T.TERRACOTTA_2 : 160,
      T.TERRACOTTA_3 !== undefined ? T.TERRACOTTA_3 : 161,
      T.TERRACOTTA_4 !== undefined ? T.TERRACOTTA_4 : 162,
      T.TERRACOTTA_5 !== undefined ? T.TERRACOTTA_5 : 163,
      T.TERRACOTTA_6 !== undefined ? T.TERRACOTTA_6 : 164,
      T.TERRACOTTA_7 !== undefined ? T.TERRACOTTA_7 : 165,
    ];
    const TEX_CHERRY_LEAVES = T.CHERRY_LEAVES !== undefined ? T.CHERRY_LEAVES : 170;

    const cx = chunk.cx | 0;
    const cz = chunk.cz | 0;
    const wx0 = cx * CHUNK_X;
    const wz0 = cz * CHUNK_Z;
    const blocks = chunk.blocks;
    const meta = chunk.meta || null;
    const light = chunk.light || null;
    const biomes = chunk.biomes || null;

    // Fast single pass to find vertical bounds per render pass and short-circuit empty chunks.
    let solidMinY = CHUNK_Y, solidMaxY = -1;
    let transMinY = CHUNK_Y, transMaxY = -1;
    let specialMinY = CHUNK_Y, specialMaxY = -1;
    let hasPortal = false;
    let hasEndPortal = false;
    let enchantTables = null;

    for (let y = 0; y < CHUNK_Y; y++) {
      const yOff = y << 8;
      let ySolid = false;
      let yTrans = false;
      let ySpecial = false;
      for (let i = yOff, end = yOff + 256; i < end; i++) {
        const id = blocks[i];
        if (id === 0) continue;
        if (isSolidGreedy[id]) {
          ySolid = true;
        } else if (isSpecialPassBlock[id]) {
          ySpecial = true;
        } else if (isTranslucentBlock[id]) {
          yTrans = true;
          if (isPortalBlock[id]) hasPortal = true;
          if (isEndPortalBlock[id]) hasEndPortal = true;
        }
      }
      if (ySolid) {
        if (y < solidMinY) solidMinY = y;
        solidMaxY = y;
      }
      if (yTrans) {
        if (y < transMinY) transMinY = y;
        transMaxY = y;
      }
      if (ySpecial) {
        if (y < specialMinY) specialMinY = y;
        specialMaxY = y;
      }
    }

    if (solidMaxY < 0 && transMaxY < 0 && specialMaxY < 0) {
      return {
        solidVerts: new Float32Array(0),
        solidIndices: new Uint32Array(0),
        cutoutVerts: new Float32Array(0),
        cutoutIndices: new Uint32Array(0),
        transVerts: new Float32Array(0),
        transIndices: new Uint32Array(0),
        enchantTables: null,
        cx: cx,
        cz: cz,
      };
    }

    ensureMaskCap(CHUNK_X * CHUNK_Y);

    // Cache 3x3 neighbor chunks (including diagonal corners) for seamless cross-border lighting/AO/water/redstone
    const hasGetChunk = !!(world && typeof world.getChunk === 'function');
    const hasChunksMap = !!(world && world.chunks && typeof world.chunks.get === 'function');
    const hasChunkAccess = hasGetChunk || hasChunksMap;

    const nbrBlocks = new Array(9);
    const nbrMeta = new Array(9);
    const nbrLight = new Array(9);
    const nbrBiomes = new Array(9);
    for (let oz = -1; oz <= 1; oz++) {
      for (let ox = -1; ox <= 1; ox++) {
        const idx = (oz + 1) * 3 + (ox + 1);
        if (ox === 0 && oz === 0) {
          nbrBlocks[idx] = blocks;
          nbrMeta[idx] = meta;
          nbrLight[idx] = light;
          nbrBiomes[idx] = biomes;
        } else {
          const nc = hasGetChunk
            ? world.getChunk(cx + ox, cz + oz)
            : (hasChunksMap ? world.chunks.get((cx + ox) + ',' + (cz + oz)) : null);
          const ready = !!(nc && nc.blocks && nc.generated !== false);
          nbrBlocks[idx] = ready ? nc.blocks : null;
          nbrMeta[idx] = (ready && nc.meta) ? nc.meta : null;
          nbrLight[idx] = (nc && nc.light && nc.lit !== false) ? nc.light : null;
          nbrBiomes[idx] = (ready && nc.biomes) ? nc.biomes : null;
        }
      }
    }

    function sampleBlock(lx, ly, lz, unloadedFallback) {
      if (ly < 0) return BEDROCK;
      if (ly >= CHUNK_Y) return 0;
      if ((lx | lz) >= 0 && lx < CHUNK_X && lz < CHUNK_Z) {
        return blocks[(ly << 8) | (lz << 4) | lx];
      }
      if (hasChunkAccess) {
        let ox = 1, oz = 1;
        let sx = lx, sz = lz;
        if (sx < 0) { ox = 0; sx += CHUNK_X; } else if (sx >= CHUNK_X) { ox = 2; sx -= CHUNK_X; }
        if (sz < 0) { oz = 0; sz += CHUNK_Z; } else if (sz >= CHUNK_Z) { oz = 2; sz -= CHUNK_Z; }
        const arr = nbrBlocks[oz * 3 + ox];
        return arr ? arr[(ly << 8) | (sz << 4) | sx] : unloadedFallback;
      }
      if (world && typeof world.getBlock === 'function') {
        return world.getBlock(wx0 + lx, ly, wz0 + lz);
      }
      return unloadedFallback;
    }

    function sampleMeta(lx, ly, lz) {
      if (ly < 0 || ly >= CHUNK_Y) return 0;
      if ((lx | lz) >= 0 && lx < CHUNK_X && lz < CHUNK_Z) {
        return meta ? meta[(ly << 8) | (lz << 4) | lx] : 0;
      }
      if (hasChunkAccess) {
        let ox = 1, oz = 1;
        let sx = lx, sz = lz;
        if (sx < 0) { ox = 0; sx += CHUNK_X; } else if (sx >= CHUNK_X) { ox = 2; sx -= CHUNK_X; }
        if (sz < 0) { oz = 0; sz += CHUNK_Z; } else if (sz >= CHUNK_Z) { oz = 2; sz -= CHUNK_Z; }
        const marr = nbrMeta[oz * 3 + ox];
        return marr ? marr[(ly << 8) | (sz << 4) | sx] : 0;
      }
      if (world && typeof world.getMeta === 'function') {
        return world.getMeta(wx0 + lx, ly, wz0 + lz);
      }
      return 0;
    }

    function sampleBiome(lx, lz) {
      if ((lx | lz) >= 0 && lx < CHUNK_X && lz < CHUNK_Z) {
        if (biomes) return biomes[(lz << 4) | lx] & 31;
      } else if (hasChunkAccess) {
        let ox = 1, oz = 1;
        let sx = lx, sz = lz;
        if (sx < 0) { ox = 0; sx += CHUNK_X; } else if (sx >= CHUNK_X) { ox = 2; sx -= CHUNK_X; }
        if (sz < 0) { oz = 0; sz += CHUNK_Z; } else if (sz >= CHUNK_Z) { oz = 2; sz -= CHUNK_Z; }
        const barr = nbrBiomes[oz * 3 + ox];
        if (barr) return barr[(sz << 4) | sx] & 31;
      }
      if (world) {
        if (typeof world.getBiomeAt === 'function') return world.getBiomeAt(wx0 + lx, wz0 + lz) & 31;
        if (typeof world.getBiome === 'function') return world.getBiome(wx0 + lx, wz0 + lz) & 31;
      }
      return 2; // PLAINS
    }

    const hasAtmoBlend = !!(typeof MC !== 'undefined' && MC.Atmosphere && typeof MC.Atmosphere.sampleBlendedBiomeColor === 'function');
    function sampleBiomeWorld(wx, wz) {
      return sampleBiome(wx - wx0, wz - wz0);
    }
    function sampleGrassTint15(lx, lz) {
      const b0 = sampleBiome(lx, lz);
      if (!hasAtmoBlend) return biomeGrassTint15[b0];
      if (
        sampleBiome(lx - 2, lz) === b0 &&
        sampleBiome(lx + 2, lz) === b0 &&
        sampleBiome(lx, lz - 2) === b0 &&
        sampleBiome(lx, lz + 2) === b0
      ) {
        return biomeGrassTint15[b0];
      }
      const c = MC.Atmosphere.sampleBlendedBiomeColor(sampleBiomeWorld, wx0 + lx, wz0 + lz, 'grass', 2);
      return c ? packTintRGB555(c[0], c[1], c[2]) : biomeGrassTint15[b0];
    }
    function sampleFoliageTint15(lx, lz) {
      const b0 = sampleBiome(lx, lz);
      if (!hasAtmoBlend) return biomeFoliageTint15[b0];
      if (
        sampleBiome(lx - 2, lz) === b0 &&
        sampleBiome(lx + 2, lz) === b0 &&
        sampleBiome(lx, lz - 2) === b0 &&
        sampleBiome(lx, lz + 2) === b0
      ) {
        return biomeFoliageTint15[b0];
      }
      const c = MC.Atmosphere.sampleBlendedBiomeColor(sampleBiomeWorld, wx0 + lx, wz0 + lz, 'foliage', 2);
      return c ? packTintRGB555(c[0], c[1], c[2]) : biomeFoliageTint15[b0];
    }

    function sampleLight(lx, ly, lz) {
      if (ly >= CHUNK_Y) return 240; // sky=15, block=0
      if (ly < 0) return 0;
      if ((lx | lz) >= 0 && lx < CHUNK_X && lz < CHUNK_Z) {
        return light ? light[(ly << 8) | (lz << 4) | lx] : 240;
      }
      if (hasChunkAccess) {
        let ox = 1, oz = 1;
        let sx = lx, sz = lz;
        if (sx < 0) { ox = 0; sx += CHUNK_X; } else if (sx >= CHUNK_X) { ox = 2; sx -= CHUNK_X; }
        if (sz < 0) { oz = 0; sz += CHUNK_Z; } else if (sz >= CHUNK_Z) { oz = 2; sz -= CHUNK_Z; }
        const larr = nbrLight[oz * 3 + ox];
        if (larr) return larr[(ly << 8) | (sz << 4) | sx];
        // Unloaded or unlit neighbor: never clamp into an opaque edge block (light=0),
        // which causes pitch-black chunk boundary cliffs before neighbor lighting finishes.
        const clx = lx < 0 ? 0 : (lx >= CHUNK_X ? CHUNK_X - 1 : lx);
        const clz = lz < 0 ? 0 : (lz >= CHUNK_Z ? CHUNK_Z - 1 : lz);
        if (!light) return 240;
        const cIdx = (ly << 8) | (clz << 4) | clx;
        if (!isOpaqueOccluder[blocks[cIdx]]) return light[cIdx];
        if (ly + 1 < CHUNK_Y) {
          const upIdx = ((ly + 1) << 8) | (clz << 4) | clx;
          if (!isOpaqueOccluder[blocks[upIdx]]) return light[upIdx];
        }
        return (world && world.dimension === 'nether') ? 0 : 240;
      }
      if (world) {
        if (typeof world.getPackedLight === 'function') {
          return world.getPackedLight(wx0 + lx, ly, wz0 + lz);
        }
        if (typeof world.getSkyLight === 'function' && typeof world.getBlockLight === 'function') {
          const s = world.getSkyLight(wx0 + lx, ly, wz0 + lz) & 15;
          const b = world.getBlockLight(wx0 + lx, ly, wz0 + lz) & 15;
          return (s << 4) | b;
        }
      }
      return 240;
    }

    function opaqueForAO(lx, ly, lz) {
      return isOpaqueOccluder[sampleBlock(lx, ly, lz, 0)];
    }

    function smoothCornerLight(centerLight, s1Occ, lS1, s2Occ, lS2, cOcc, lC) {
      let sumSky = (centerLight >> 4) & 15;
      let sumBlk = centerLight & 15;
      let count = 1;
      if (!s1Occ) {
        sumSky += (lS1 >> 4) & 15;
        sumBlk += lS1 & 15;
        count++;
      }
      if (!s2Occ) {
        sumSky += (lS2 >> 4) & 15;
        sumBlk += lS2 & 15;
        count++;
      }
      if ((!s1Occ || !s2Occ) && !cOcc) {
        sumSky += (lC >> 4) & 15;
        sumBlk += lC & 15;
        count++;
      }
      const avgSky = Math.round(sumSky / count);
      const avgBlk = Math.round(sumBlk / count);
      return (avgSky << 4) | avgBlk;
    }

    // Reusable 4-corner scratch arrays
    const cAO = new Uint8Array(4);
    const cLight = new Uint8Array(4);

    function computeFaceCorners(ax, ay, az, udx, udy, udz, vdx, vdy, vdz, minBlockLight) {
      const lCenter = sampleLight(ax, ay, az);

      if (!smoothLighting) {
        let flat = lCenter;
        if (minBlockLight > 0 && (flat & 15) < minBlockLight) {
          flat = (flat & 240) | minBlockLight;
        }
        cAO[0] = 3; cAO[1] = 3; cAO[2] = 3; cAO[3] = 3;
        cLight[0] = flat; cLight[1] = flat; cLight[2] = flat; cLight[3] = flat;
        return;
      }

      const um = opaqueForAO(ax - udx, ay - udy, az - udz);
      const up = opaqueForAO(ax + udx, ay + udy, az + udz);
      const vm = opaqueForAO(ax - vdx, ay - vdy, az - vdz);
      const vp = opaqueForAO(ax + vdx, ay + vdy, az + vdz);

      const c0 = opaqueForAO(ax - udx - vdx, ay - udy - vdy, az - udz - vdz);
      const c1 = opaqueForAO(ax + udx - vdx, ay + udy - vdy, az + udz - vdz);
      const c2 = opaqueForAO(ax + udx + vdx, ay + udy + vdy, az + udz + vdz);
      const c3 = opaqueForAO(ax - udx + vdx, ay - udy + vdy, az - udz + vdz);

      cAO[0] = calcAO(um, vm, c0);
      cAO[1] = calcAO(up, vm, c1);
      cAO[2] = calcAO(up, vp, c2);
      cAO[3] = calcAO(um, vp, c3);

      const lUm = um ? 0 : sampleLight(ax - udx, ay - udy, az - udz);
      const lUp = up ? 0 : sampleLight(ax + udx, ay + udy, az + udz);
      const lVm = vm ? 0 : sampleLight(ax - vdx, ay - vdy, az - vdz);
      const lVp = vp ? 0 : sampleLight(ax + vdx, ay + vdy, az + vdz);

      const lC0 = ((um && vm) || c0) ? 0 : sampleLight(ax - udx - vdx, ay - udy - vdy, az - udz - vdz);
      const lC1 = ((up && vm) || c1) ? 0 : sampleLight(ax + udx - vdx, ay + udy - vdy, az + udz - vdz);
      const lC2 = ((up && vp) || c2) ? 0 : sampleLight(ax + udx + vdx, ay + udy + vdy, az + udz + vdz);
      const lC3 = ((um && vp) || c3) ? 0 : sampleLight(ax - udx + vdx, ay - udy + vdy, az - udz + vdz);

      let p0 = smoothCornerLight(lCenter, um, lUm, vm, lVm, c0, lC0);
      let p1 = smoothCornerLight(lCenter, up, lUp, vm, lVm, c1, lC1);
      let p2 = smoothCornerLight(lCenter, up, lUp, vp, lVp, c2, lC2);
      let p3 = smoothCornerLight(lCenter, um, lUm, vp, lVp, c3, lC3);

      if (minBlockLight > 0) {
        if ((p0 & 15) < minBlockLight) p0 = (p0 & 240) | minBlockLight;
        if ((p1 & 15) < minBlockLight) p1 = (p1 & 240) | minBlockLight;
        if ((p2 & 15) < minBlockLight) p2 = (p2 & 240) | minBlockLight;
        if ((p3 & 15) < minBlockLight) p3 = (p3 & 240) | minBlockLight;
      }

      cLight[0] = p0;
      cLight[1] = p1;
      cLight[2] = p2;
      cLight[3] = p3;
    }

    solidVBuf.len = 0;
    solidIBuf.len = 0;
    cutoutVBuf.len = 0;
    cutoutIBuf.len = 0;
    transVBuf.len = 0;
    transIBuf.len = 0;

    const pos = [0, 0, 0];

    function sweepGreedy(uSize, vStart, vEnd, emitFn, checkAO) {
      for (let v = vStart; v <= vEnd; v++) {
        const vRow = v * uSize;
        for (let u = 0; u < uSize; ) {
          const a = maskA[vRow + u];
          if (a === 0) {
            u++;
            continue;
          }
          const b = maskB[vRow + u];
          // Preserve per-block AO and smooth-lighting gradients: only merge along an axis
          // when vertex attributes are constant along that axis.
          const l0 = b & 255;
          const l1 = (b >>> 8) & 255;
          const l2 = (b >>> 16) & 255;
          const l3 = (b >>> 24) & 255;
          let canMergeU = (l0 === l1 && l3 === l2);
          let canMergeV = (l0 === l3 && l1 === l2);
          if (checkAO) {
            const ao0 = (a >>> 8) & 3;
            const ao1 = (a >>> 10) & 3;
            const ao2 = (a >>> 12) & 3;
            const ao3 = (a >>> 14) & 3;
            if (ao0 !== ao1 || ao3 !== ao2) canMergeU = false;
            if (ao0 !== ao3 || ao1 !== ao2) canMergeV = false;
          }
          let w = 1;
          if (canMergeU) {
            while (u + w < uSize && maskA[vRow + u + w] === a && maskB[vRow + u + w] === b) {
              w++;
            }
          }
          let h = 1;
          if (canMergeV) {
            outer: while (v + h <= vEnd) {
              const rOff = (v + h) * uSize + u;
              for (let k = 0; k < w; k++) {
                if (maskA[rOff + k] !== a || maskB[rOff + k] !== b) break outer;
              }
              h++;
            }
          }
          for (let dv = 0; dv < h; dv++) {
            const rOff = (v + dv) * uSize + u;
            for (let du = 0; du < w; du++) {
              maskA[rOff + du] = 0;
            }
          }
          emitFn(a, b, u, v, w, h);
          u += w;
        }
      }
    }

    // =========================================================================
    // PASS 1: Solid Opaque Greedy Mesh (9 floats/vert + biome tint in maskA/aLight)
    // =========================================================================
    if (solidMaxY >= 0) {
      for (let f = 0; f < 6; f++) {
        const face = FACES[f];
        const axis = face.axis, uAxis = face.uAxis, vAxis = face.vAxis;
        const nx = face.nx, ny = face.ny, nz = face.nz;
        const uSize = CHUNK_X;
        const dStart = axis === 1 ? solidMinY : 0;
        const dEnd = axis === 1 ? solidMaxY : (axis === 0 ? CHUNK_X - 1 : CHUNK_Z - 1);
        const vStart = vAxis === 1 ? solidMinY : 0;
        const vEnd = vAxis === 1 ? solidMaxY : CHUNK_Z - 1;
        const udx = uAxis === 0 ? 1 : 0, udy = uAxis === 1 ? 1 : 0, udz = uAxis === 2 ? 1 : 0;
        const vdx = vAxis === 0 ? 1 : 0, vdy = vAxis === 1 ? 1 : 0, vdz = vAxis === 2 ? 1 : 0;

        for (let d = dStart; d <= dEnd; d++) {
          let anyFace = false;
          for (let v = vStart; v <= vEnd; v++) {
            const rowOff = v * uSize;
            for (let u = 0; u < uSize; u++) {
              pos[axis] = d; pos[uAxis] = u; pos[vAxis] = v;
              const lx = pos[0], ly = pos[1], lz = pos[2];
              const idx = (ly << 8) | (lz << 4) | lx;
              const id = blocks[idx];
              if (!isSolidGreedy[id]) {
                maskA[rowOff + u] = 0;
                continue;
              }
              const nid = sampleBlock(lx + nx, ly + ny, lz + nz, BEDROCK);
              if (isOpaqueOccluder[nid]) {
                maskA[rowOff + u] = 0;
                continue;
              }

              let tex = faceTexTable[id * 6 + f];
              let tint15 = 0;
              let minBlk = blockEmitTable[id] >= 15 ? 15 : 0;

              // Directional full blocks (FURNACE, FURNACE_LIT)
              if (isDirectionalBlock[id] && f >= 2) {
                const m = meta ? meta[idx] : 0;
                const frontFace = FACING_TO_FACE[m & 3];
                if (f === frontFace) {
                  tex = faceTexTable[id * 6 + 4]; // front texture
                  if (id === FURNACE_LIT) minBlk = 14;
                } else {
                  tex = faceTexTable[id * 6 + 2]; // side texture
                }
              }

              // Per-biome grass tinting (top grayscale + authentic Java 2-pass brown dirt + tinted grass side fringe)
              let grassSideOverlayTint = 0;
              if (id === GRASS) {
                if (f === 0 && hasGrayGrassTop) {
                  tex = TEX_GRASS_TOP_GRAY;
                  tint15 = sampleGrassTint15(lx, lz);
                } else if (f >= 2 && hasGrassSideOverlay) {
                  tex = TEX_DIRT;
                  tint15 = 0;
                  grassSideOverlayTint = sampleGrassTint15(lx, lz);
                }
              } else if (id === STONE_BRICKS) {
                const variant = (meta ? meta[idx] : 0) & 3;
                tex = TEX_STONE_BRICKS[variant];
              } else if (id === TERRACOTTA) {
                const band = (meta ? meta[idx] : 0) & 7;
                tex = TEX_TERRACOTTA[band];
              } else if (id === JUKEBOX) {
                tex = f === 0 ? TEX_JUKEBOX_TOP : TEX_JUKEBOX_SIDE;
              } else if (id === NOTE_BLOCK) {
                tex = TEX_NOTE_BLOCK;
              }

              computeFaceCorners(lx + nx, ly + ny, lz + nz, udx, udy, udz, vdx, vdy, vdz, minBlk);
              const submerged = (nid === WATER) ? 1 : 0;

              if (grassSideOverlayTint !== 0) {
                const oPlaneD = d + face.off + (nx + nz) * 0.0015;
                const oSub = submerged ? SUBMERGED_BIT : 0;
                const oTintShift = (grassSideOverlayTint & 0x7FFF) << 8;
                const oPos = [0, 0, 0];
                oPos[axis] = oPlaneD;
                oPos[uAxis] = u;     oPos[vAxis] = v;     const ox0 = oPos[0] + wx0, oy0 = oPos[1], oz0 = oPos[2] + wz0;
                oPos[uAxis] = u + 1; oPos[vAxis] = v;     const ox1 = oPos[0] + wx0, oy1 = oPos[1], oz1 = oPos[2] + wz0;
                oPos[uAxis] = u + 1; oPos[vAxis] = v + 1; const ox2 = oPos[0] + wx0, oy2 = oPos[1], oz2 = oPos[2] + wz0;
                oPos[uAxis] = u;     oPos[vAxis] = v + 1; const ox3 = oPos[0] + wx0, oy3 = oPos[1], oz3 = oPos[2] + wz0;
                const ou0 = face.flipU ? 1 : 0, ou1 = face.flipU ? 0 : 1;
                emitLitQuad9(
                  cutoutVBuf, cutoutIBuf, face,
                  ox0, oy0, oz0, ox1, oy1, oz1, ox2, oy2, oz2, ox3, oy3, oz3,
                  ou0, 1, ou1, 1, ou1, 0, ou0, 0,
                  TEX_GRASS_SIDE_OVERLAY,
                  AO_CURVE[cAO[0]], AO_CURVE[cAO[1]], AO_CURVE[cAO[2]], AO_CURVE[cAO[3]],
                  oSub | oTintShift | cLight[0],
                  oSub | oTintShift | cLight[1],
                  oSub | oTintShift | cLight[2],
                  oSub | oTintShift | cLight[3]
                );
              }

              // Pack into maskA (32 bits): [0..7]=tex+1, [8..15]=AO(4x2), [16..30]=tint15, [31]=submerged
              maskA[rowOff + u] = (
                ((tex + 1) & 255) |
                (cAO[0] << 8) | (cAO[1] << 10) | (cAO[2] << 12) | (cAO[3] << 14) |
                ((tint15 & 0x7FFF) << 16) |
                (submerged << 31)
              ) >>> 0;
              maskB[rowOff + u] = (cLight[0] | (cLight[1] << 8) | (cLight[2] << 16) | (cLight[3] << 24)) >>> 0;
              anyFace = true;
            }
          }
          if (!anyFace) continue;

          const planeD = d + face.off;
          sweepGreedy(uSize, vStart, vEnd, function (a, b, u, v, w, h) {
            const tex = (a & 255) - 1;
            const a0 = AO_CURVE[(a >>> 8) & 3];
            const a1 = AO_CURVE[(a >>> 10) & 3];
            const a2 = AO_CURVE[(a >>> 12) & 3];
            const a3 = AO_CURVE[(a >>> 14) & 3];
            const tintShift = ((a >>> 16) & 0x7FFF) << 8;
            const submergedShift = (a >>> 31) ? SUBMERGED_BIT : 0;

            const l0 = submergedShift | tintShift | (b & 255);
            const l1 = submergedShift | tintShift | ((b >>> 8) & 255);
            const l2 = submergedShift | tintShift | ((b >>> 16) & 255);
            const l3 = submergedShift | tintShift | ((b >>> 24) & 255);

            pos[axis] = planeD;
            pos[uAxis] = u;     pos[vAxis] = v;     const x0 = pos[0] + wx0, y0 = pos[1], z0 = pos[2] + wz0;
            pos[uAxis] = u + w; pos[vAxis] = v;     const x1 = pos[0] + wx0, y1 = pos[1], z1 = pos[2] + wz0;
            pos[uAxis] = u + w; pos[vAxis] = v + h; const x2 = pos[0] + wx0, y2 = pos[1], z2 = pos[2] + wz0;
            pos[uAxis] = u;     pos[vAxis] = v + h; const x3 = pos[0] + wx0, y3 = pos[1], z3 = pos[2] + wz0;

            let u0, v0, u1, v1, u2, v2, u3, v3;
            if (face.side) {
              if (face.flipU) {
                u0 = w; v0 = h; u1 = 0; v1 = h; u2 = 0; v2 = 0; u3 = w; v3 = 0;
              } else {
                u0 = 0; v0 = h; u1 = w; v1 = h; u2 = w; v2 = 0; u3 = 0; v3 = 0;
              }
            } else {
              u0 = 0; v0 = 0; u1 = w; v1 = 0; u2 = w; v2 = h; u3 = 0; v3 = h;
            }

            emitLitQuad9(
              solidVBuf, solidIBuf, face,
              x0, y0, z0, x1, y1, z1, x2, y2, z2, x3, y3, z3,
              u0, v0, u1, v1, u2, v2, u3, v3,
              tex, a0, a1, a2, a3, l0, l1, l2, l3
            );
          }, true);
        }
      }
    }

    // Helper for emitting a sub-box with smooth lighting on exterior faces into solidVBuf
    function emitSubBoxSolid(lx, ly, lz, wx, wy, wz, bx0, by0, bz0, bx1, by1, bz1, texFaces, skipMask, minBlk) {
      for (let f = 0; f < 6; f++) {
        if (skipMask & (1 << f)) continue;
        const face = FACES[f];
        // Cull only when face lies flush on the outer unit cube boundary and neighbor is opaque
        const flush = (
          (f === 0 && by1 >= 0.999) ||
          (f === 1 && by0 <= 0.001) ||
          (f === 2 && bx1 >= 0.999) ||
          (f === 3 && bx0 <= 0.001) ||
          (f === 4 && bz1 >= 0.999) ||
          (f === 5 && bz0 <= 0.001)
        );
        const nid = sampleBlock(lx + face.nx, ly + face.ny, lz + face.nz, BEDROCK);
        if (flush && isOpaqueOccluder[nid]) continue;
        const subBit = (nid === WATER) ? SUBMERGED_BIT : 0;
        const udx = face.uAxis === 0 ? 1 : 0, udy = face.uAxis === 1 ? 1 : 0, udz = face.uAxis === 2 ? 1 : 0;
        const vdx = face.vAxis === 0 ? 1 : 0, vdy = face.vAxis === 1 ? 1 : 0, vdz = face.vAxis === 2 ? 1 : 0;
        if (flush) {
          computeFaceCorners(lx + face.nx, ly + face.ny, lz + face.nz, udx, udy, udz, vdx, vdy, vdz, minBlk || 0);
        } else {
          computeFaceCorners(lx, ly, lz, udx, udy, udz, vdx, vdy, vdz, minBlk || 0);
        }

        let uMin, uMax, vTop, vBot;
        if (f <= 1) {
          uMin = bx0; uMax = bx1; vTop = bz0; vBot = bz1;
        } else if (f === 2 || f === 3) {
          uMin = bz0; uMax = bz1; vTop = 1.0 - by1; vBot = 1.0 - by0;
        } else {
          uMin = bx0; uMax = bx1; vTop = 1.0 - by1; vBot = 1.0 - by0;
        }

        const tex = Array.isArray(texFaces) ? texFaces[f] : texFaces;
        emitBoxFace9(
          solidVBuf, solidIBuf, f,
          wx + bx0, wy + by0, wz + bz0,
          wx + bx1, wy + by1, wz + bz1,
          uMin, uMax, vTop, vBot,
          tex,
          AO_CURVE[cAO[0]], AO_CURVE[cAO[1]], AO_CURVE[cAO[2]], AO_CURVE[cAO[3]],
          subBit | cLight[0], subBit | cLight[1], subBit | cLight[2], subBit | cLight[3]
        );
      }
    }

    // =========================================================================
    // PASS 2: Metadata-Driven Custom 3D Blocks & Cutout Geometry (9 floats/vert)
    // =========================================================================
    if (specialMaxY >= 0) {
      const scanMinY = specialMinY < CHUNK_Y ? specialMinY : 0;
      const scanMaxY = specialMaxY >= 0 ? specialMaxY : CHUNK_Y - 1;

      for (let ly = scanMinY; ly <= scanMaxY; ly++) {
        const yOff = ly << 8;
        for (let lz = 0; lz < CHUNK_Z; lz++) {
          const zOff = yOff | (lz << 4);
          for (let lx = 0; lx < CHUNK_X; lx++) {
            const idx = zOff | lx;
            const id = blocks[idx];
            if (id === 0 || !isSpecialPassBlock[id]) continue;

            const m = meta ? meta[idx] : 0;
            const wx = wx0 + lx;
            const wy = ly;
            const wz = wz0 + lz;

            // 1. L-shaped Stairs (OAK_STAIRS, COBBLE_STAIRS) — 4 facings + upside-down
            if (isStairsBlock[id]) {
              const tex = faceTexTable[id * 6 + 0];
              const facing = m & 3; // 0:+Z, 1:-Z, 2:-X, 3:+X
              const upsideDown = (m & 4) !== 0;
              const baseY0 = upsideDown ? 0.5 : 0.0;
              const baseY1 = upsideDown ? 1.0 : 0.5;
              const stepY0 = upsideDown ? 0.0 : 0.5;
              const stepY1 = upsideDown ? 0.5 : 1.0;

              let sx0 = 0, sx1 = 1, sz0 = 0, sz1 = 1;
              if (facing === 0) { sz0 = 0.5; sz1 = 1.0; }       // South (+Z)
              else if (facing === 1) { sz0 = 0.0; sz1 = 0.5; }  // North (-Z)
              else if (facing === 2) { sx0 = 0.0; sx1 = 0.5; }  // West (-X)
              else { sx0 = 0.5; sx1 = 1.0; }                    // East (+X)

              // Base half-slab + upper/lower step block (skip interior joined face on step)
              emitSubBoxSolid(lx, ly, lz, wx, wy, wz, 0, baseY0, 0, 1, baseY1, 1, tex, 0, 0);
              const skipStepFace = upsideDown ? (1 << 0) : (1 << 1);
              emitSubBoxSolid(lx, ly, lz, wx, wy, wz, sx0, stepY0, sz0, sx1, stepY1, sz1, tex, skipStepFace, 0);
              continue;
            }

            // 2. Inset 14x14x14 3D Chest (4 facings + protruding 3D latch)
            if (id === CHEST) {
              const facing = m & 3;
              const frontFace = FACING_TO_FACE[facing];
              const tTop = faceTexTable[id * 6 + 0];
              const tBot = faceTexTable[id * 6 + 1];
              const tSide = faceTexTable[id * 6 + 2];
              const tFront = faceTexTable[id * 6 + 4];
              const pl = sampleLight(lx, ly, lz);

              const x0 = wx + 0.0625, x1 = wx + 0.9375;
              const y0 = wy,          y1 = wy + 0.875;
              const z0 = wz + 0.0625, z1 = wz + 0.9375;

              for (let f = 0; f < 6; f++) {
                const face = FACES[f];
                if (f === 1 && isOpaqueOccluder[sampleBlock(lx, ly - 1, lz, BEDROCK)]) continue;
                const tex = f === 0 ? tTop : (f === 1 ? tBot : (f === frontFace ? tFront : tSide));
                const fl = maxPackedLight(pl, sampleLight(lx + face.nx, ly + face.ny, lz + face.nz));
                const aoBot = f >= 2 ? 0.88 : 0.95;
                emitBoxFace9(
                  solidVBuf, solidIBuf, f,
                  x0, y0, z0, x1, y1, z1,
                  0.0, 1.0, 0.0, 1.0,
                  tex,
                  aoBot, aoBot, 1.0, 1.0,
                  fl, fl, fl, fl
                );
              }

              // 3D front latch nub (2/16 wide, 4/16 tall, 1/16 deep)
              let lx0 = wx + 0.4375, lx1 = wx + 0.5625;
              let lz0 = wz + 0.4375, lz1 = wz + 0.5625;
              const ly0 = wy + 0.4375, ly1 = wy + 0.6875;
              if (frontFace === 4) { lz0 = z1; lz1 = z1 + 0.0625; }
              else if (frontFace === 5) { lz1 = z0; lz0 = z0 - 0.0625; }
              else if (frontFace === 2) { lx0 = x1; lx1 = x1 + 0.0625; }
              else { lx1 = x0; lx0 = x0 - 0.0625; }

              const latchU0 = (T.CHEST_LATCH !== undefined) ? 0.0 : 0.4375;
              const latchU1 = (T.CHEST_LATCH !== undefined) ? 1.0 : 0.5625;
              const latchV0 = (T.CHEST_LATCH !== undefined) ? 0.0 : 0.25;
              const latchV1 = (T.CHEST_LATCH !== undefined) ? 1.0 : 0.50;
              for (let lf = 0; lf < 6; lf++) {
                emitBoxFace9(
                  solidVBuf, solidIBuf, lf,
                  lx0, ly0, lz0, lx1, ly1, lz1,
                  latchU0, latchU1, latchV0, latchV1,
                  TEX_CHEST_LATCH,
                  1.0, 1.0, 1.0, 1.0,
                  pl, pl, pl, pl
                );
              }
              continue;
            }

            // 3. Enchanting Table (0.75-tall obsidian pedestal + red cloth top; floating book handled in renderer.js)
            if (id === ENCHANTING_TABLE) {
              if (!enchantTables) enchantTables = [];
              enchantTables.push([wx, wy, wz]);
              const eFaces = [TEX_ENCH_TOP, TEX_ENCH_BOT, TEX_ENCH_SIDE, TEX_ENCH_SIDE, TEX_ENCH_SIDE, TEX_ENCH_SIDE];
              emitSubBoxSolid(lx, ly, lz, wx, wy, wz, 0, 0, 0, 1, 0.75, 1, eFaces, 0, 7);
              continue;
            }

            // 4. Farmland (0.9375-tall, dry vs wet hydrated top)
            if (id === FARMLAND) {
              const wet = (m & 1) !== 0;
              const topTex = wet ? TEX_FARM_WET : TEX_FARM_DRY;
              const fFaces = [topTex, TEX_DIRT, TEX_DIRT, TEX_DIRT, TEX_DIRT, TEX_DIRT];
              emitSubBoxSolid(lx, ly, lz, wx, wy, wz, 0, 0, 0, 1, 0.9375, 1, fFaces, 0, 0);
              continue;
            }

            // 5. End Portal Frame (0.8125-tall + optional glowing Eye of Ender cube)
            if (id === END_PORTAL_FRAME) {
              const hasEye = (m & 4) !== 0;
              const epFaces = [TEX_END_FRAME_TOP, TEX_END_STONE, TEX_END_FRAME_SIDE, TEX_END_FRAME_SIDE, TEX_END_FRAME_SIDE, TEX_END_FRAME_SIDE];
              emitSubBoxSolid(lx, ly, lz, wx, wy, wz, 0, 0, 0, 1, 0.8125, 1, epFaces, 0, 0);
              if (hasEye) {
                const plEye = (sampleLight(lx, ly, lz) & 240) | 14;
                for (let ef = 0; ef < 6; ef++) {
                  if (ef === 1) continue;
                  emitBoxFace9(
                    solidVBuf, solidIBuf, ef,
                    wx + 0.25, wy + 0.8125, wz + 0.25,
                    wx + 0.75, wy + 1.0,    wz + 0.75,
                    0.0, 1.0, 0.0, 1.0,
                    TEX_END_EYE,
                    1.0, 1.0, 1.0, 1.0,
                    plEye, plEye, plEye, plEye
                  );
                }
              }
              continue;
            }

            // 6. Dragon Egg (iconic stepped 4-tier obsidian-violet voxel egg)
            if (id === DRAGON_EGG) {
              const pl = maxPackedLight(sampleLight(lx, ly, lz), 6);
              const tiers = [
                [0.1875, 0.0,    0.8125, 0.1875],
                [0.0625, 0.1875, 0.9375, 0.5625],
                [0.1875, 0.5625, 0.8125, 0.8125],
                [0.3125, 0.8125, 0.6875, 1.0],
              ];
              for (let ti = 0; ti < tiers.length; ti++) {
                const t = tiers[ti];
                for (let f = 0; f < 6; f++) {
                  emitBoxFace9(
                    solidVBuf, solidIBuf, f,
                    wx + t[0], wy + t[1], wz + t[0],
                    wx + t[2], wy + t[3], wz + t[2],
                    t[0], t[2], 1.0 - t[3], 1.0 - t[1],
                    TEX_DRAGON_EGG,
                    0.96, 0.96, 1.0, 1.0,
                    pl, pl, pl, pl
                  );
                }
              }
              continue;
            }

            // 7. Lever (cobble base + angled stick that flips when powered)
            if (id === LEVER) {
              const mount = m & 7; // 0:floor, 1:-Z wall, 2:+Z wall, 3:-X wall, 4:+X wall
              const powered = (m & 8) !== 0;
              const pl = sampleLight(lx, ly, lz);
              const tilt = powered ? -0.22 : 0.22;

              if (mount === 1) {
                // -Z wall
                for (let f = 0; f < 6; f++) {
                  if (f === 5) continue;
                  emitBoxFace9(solidVBuf, solidIBuf, f, wx + 0.3125, wy + 0.25, wz, wx + 0.6875, wy + 0.75, wz + 0.1875, 0.25, 0.75, 0.25, 0.75, TEX_LEVER_BASE, 0.95, 0.95, 1.0, 1.0, pl, pl, pl, pl);
                }
                emitTiltedPost9(solidVBuf, solidIBuf, wx + 0.5, wy + 0.45, wz + 0.14, wx + 0.5, wy + (powered ? 0.20 : 0.82), wz + 0.46, 0.055, TEX_OAK_PLANKS, 0.35, 0.65, 0.0, 1.0, 0.35, 0.65, pl, true);
              } else if (mount === 2) {
                // +Z wall
                for (let f = 0; f < 6; f++) {
                  if (f === 4) continue;
                  emitBoxFace9(solidVBuf, solidIBuf, f, wx + 0.3125, wy + 0.25, wz + 0.8125, wx + 0.6875, wy + 0.75, wz + 1.0, 0.25, 0.75, 0.25, 0.75, TEX_LEVER_BASE, 0.95, 0.95, 1.0, 1.0, pl, pl, pl, pl);
                }
                emitTiltedPost9(solidVBuf, solidIBuf, wx + 0.5, wy + 0.45, wz + 0.86, wx + 0.5, wy + (powered ? 0.20 : 0.82), wz + 0.54, 0.055, TEX_OAK_PLANKS, 0.35, 0.65, 0.0, 1.0, 0.35, 0.65, pl, true);
              } else if (mount === 3) {
                // -X wall
                for (let f = 0; f < 6; f++) {
                  if (f === 3) continue;
                  emitBoxFace9(solidVBuf, solidIBuf, f, wx, wy + 0.25, wz + 0.3125, wx + 0.1875, wy + 0.75, wz + 0.6875, 0.25, 0.75, 0.25, 0.75, TEX_LEVER_BASE, 0.95, 0.95, 1.0, 1.0, pl, pl, pl, pl);
                }
                emitTiltedPost9(solidVBuf, solidIBuf, wx + 0.14, wy + 0.45, wz + 0.5, wx + 0.46, wy + (powered ? 0.20 : 0.82), wz + 0.5, 0.055, TEX_OAK_PLANKS, 0.35, 0.65, 0.0, 1.0, 0.35, 0.65, pl, true);
              } else if (mount === 4) {
                // +X wall
                for (let f = 0; f < 6; f++) {
                  if (f === 2) continue;
                  emitBoxFace9(solidVBuf, solidIBuf, f, wx + 0.8125, wy + 0.25, wz + 0.3125, wx + 1.0, wy + 0.75, wz + 0.6875, 0.25, 0.75, 0.25, 0.75, TEX_LEVER_BASE, 0.95, 0.95, 1.0, 1.0, pl, pl, pl, pl);
                }
                emitTiltedPost9(solidVBuf, solidIBuf, wx + 0.86, wy + 0.45, wz + 0.5, wx + 0.54, wy + (powered ? 0.20 : 0.82), wz + 0.5, 0.055, TEX_OAK_PLANKS, 0.35, 0.65, 0.0, 1.0, 0.35, 0.65, pl, true);
              } else {
                // Floor mount
                for (let f = 0; f < 6; f++) {
                  if (f === 1) continue;
                  emitBoxFace9(solidVBuf, solidIBuf, f, wx + 0.3125, wy, wz + 0.25, wx + 0.6875, wy + 0.1875, wz + 0.75, 0.25, 0.75, 0.25, 0.75, TEX_LEVER_BASE, 0.95, 0.95, 1.0, 1.0, pl, pl, pl, pl);
                }
                emitTiltedPost9(solidVBuf, solidIBuf, wx + 0.5, wy + 0.14, wz + 0.5, wx + 0.5, wy + 0.64, wz + 0.5 + tilt, 0.055, TEX_OAK_PLANKS, 0.35, 0.65, 0.0, 1.0, 0.35, 0.65, pl, false);
              }
              continue;
            }

            // 8. Stone Button (wall/floor mounted, depresses when pressed)
            if (id === STONE_BUTTON) {
              const mount = m & 7;
              const pressed = (m & 8) !== 0;
              const depth = pressed ? 0.0625 : 0.125;
              const pl = sampleLight(lx, ly, lz);
              const tex = faceTexTable[id * 6 + 0] || TEX_STONE;

              let bx0 = wx + 0.3125, bx1 = wx + 0.6875;
              let by0 = wy + 0.375,  by1 = wy + 0.625;
              let bz0 = wz + 0.3125, bz1 = wz + 0.6875;
              if (mount === 1) { bz0 = wz; bz1 = wz + depth; }
              else if (mount === 2) { bz0 = wz + 1.0 - depth; bz1 = wz + 1.0; }
              else if (mount === 3) { bx0 = wx; bx1 = wx + depth; }
              else if (mount === 4) { bx0 = wx + 1.0 - depth; bx1 = wx + 1.0; }
              else { by0 = wy; by1 = wy + depth; }

              for (let f = 0; f < 6; f++) {
                emitBoxFace9(solidVBuf, solidIBuf, f, bx0, by0, bz0, bx1, by1, bz1, 0.3, 0.7, 0.35, 0.65, tex, 0.96, 0.96, 1.0, 1.0, pl, pl, pl, pl);
              }
              continue;
            }

            // 9. Pressure Plate (flat inset plate, lowers when pressed)
            if (id === PRESSURE_PLATE) {
              const pressed = (m & 1) !== 0;
              const h = pressed ? 0.03125 : 0.0625;
              const pl = sampleLight(lx, ly, lz);
              const tex = faceTexTable[id * 6 + 0] || TEX_STONE;
              for (let f = 0; f < 6; f++) {
                if (f === 1) continue;
                emitBoxFace9(
                  solidVBuf, solidIBuf, f,
                  wx + 0.0625, wy, wz + 0.0625,
                  wx + 0.9375, wy + h, wz + 0.9375,
                  0.0625, 0.9375, f === 0 ? 0.0625 : 0.9375, f === 0 ? 0.9375 : 1.0,
                  tex, 0.98, 0.98, 1.0, 1.0, pl, pl, pl, pl
                );
              }
              continue;
            }

            // 10. Cactus: inset 1/16 on sides, emitted into solid opaque pass
            if (id === CACTUS) {
              const cx0 = wx + 0.0625, cx1 = wx + 0.9375;
              const cz0 = wz + 0.0625, cz1 = wz + 0.9375;
              const cy0 = wy, cy1 = wy + 1.0;
              for (let f = 0; f < 6; f++) {
                const face = FACES[f];
                const nid = sampleBlock(lx + face.nx, ly + face.ny, lz + face.nz, BEDROCK);
                if (isOpaqueOccluder[nid]) continue;
                if ((f === 0 || f === 1) && nid === CACTUS) continue;
                const udx = face.uAxis === 0 ? 1 : 0, udy = face.uAxis === 1 ? 1 : 0, udz = face.uAxis === 2 ? 1 : 0;
                const vdx = face.vAxis === 0 ? 1 : 0, vdy = face.vAxis === 1 ? 1 : 0, vdz = face.vAxis === 2 ? 1 : 0;
                computeFaceCorners(lx + face.nx, ly + face.ny, lz + face.nz, udx, udy, udz, vdx, vdy, vdz, 0);
                const tex = faceTexTable[id * 6 + f];
                emitBoxFace9(
                  solidVBuf, solidIBuf, f,
                  cx0, cy0, cz0, cx1, cy1, cz1,
                  0.0, 1.0, 0.0, 1.0,
                  tex,
                  AO_CURVE[cAO[0]], AO_CURVE[cAO[1]], AO_CURVE[cAO[2]], AO_CURVE[cAO[3]],
                  cLight[0], cLight[1], cLight[2], cLight[3]
                );
              }
              continue;
            }

            // 11. Half-height Slabs (bottom or top via meta & 4)
            if (isSlabBlock[id]) {
              const topHalf = (m & 4) !== 0;
              const sy0 = wy + (topHalf ? 0.5 : 0.0);
              const sy1 = wy + (topHalf ? 1.0 : 0.5);
              for (let f = 0; f < 6; f++) {
                const face = FACES[f];
                const nid = sampleBlock(lx + face.nx, ly + face.ny, lz + face.nz, BEDROCK);
                if (f === 1 && !topHalf) {
                  if (isOpaqueOccluder[nid]) continue;
                } else if (f === 0 && topHalf) {
                  if (isOpaqueOccluder[nid]) continue;
                } else if (f >= 2) {
                  if (isOpaqueOccluder[nid]) continue;
                  if (isSlabBlock[nid] && ((sampleMeta(lx + face.nx, ly + face.ny, lz + face.nz) & 4) !== 0) === topHalf) {
                    continue;
                  }
                }
                const udx = face.uAxis === 0 ? 1 : 0, udy = face.uAxis === 1 ? 1 : 0, udz = face.uAxis === 2 ? 1 : 0;
                const vdx = face.vAxis === 0 ? 1 : 0, vdy = face.vAxis === 1 ? 1 : 0, vdz = face.vAxis === 2 ? 1 : 0;
                if ((f === 0 && !topHalf) || (f === 1 && topHalf)) {
                  computeFaceCorners(lx, ly, lz, udx, udy, udz, vdx, vdy, vdz, 0);
                } else {
                  computeFaceCorners(lx + face.nx, ly + face.ny, lz + face.nz, udx, udy, udz, vdx, vdy, vdz, 0);
                }
                const tex = faceTexTable[id * 6 + f];
                const vTop = f >= 2 ? (topHalf ? 0.0 : 0.5) : 0.0;
                const vBot = f >= 2 ? (topHalf ? 0.5 : 1.0) : 1.0;
                const subBit = (nid === WATER) ? SUBMERGED_BIT : 0;
                emitBoxFace9(
                  solidVBuf, solidIBuf, f,
                  wx, sy0, wz, wx + 1.0, sy1, wz + 1.0,
                  0.0, 1.0, vTop, vBot,
                  tex,
                  AO_CURVE[cAO[0]], AO_CURVE[cAO[1]], AO_CURVE[cAO[2]], AO_CURVE[cAO[3]],
                  subBit | cLight[0], subBit | cLight[1], subBit | cLight[2], subBit | cLight[3]
                );
              }
              continue;
            }

            // 12. 3D Oak Fence: central 4/16 post + auto-connecting rails
            if (isFenceBlock[id]) {
              const tex = faceTexTable[id * 6 + 2];
              const pl = sampleLight(lx, ly, lz);
              const px0 = wx + 0.375, px1 = wx + 0.625;
              const pz0 = wz + 0.375, pz1 = wz + 0.625;
              const aboveId = sampleBlock(lx, ly + 1, lz, 0);
              const belowId = sampleBlock(lx, ly - 1, lz, BEDROCK);

              if (!isOpaqueOccluder[aboveId] && !isFenceBlock[aboveId]) {
                emitBoxFace9(solidVBuf, solidIBuf, 0, px0, wy, pz0, px1, wy + 1.0, pz1, 0.375, 0.625, 0.375, 0.625, tex, 1.0, 1.0, 1.0, 1.0, pl, pl, pl, pl);
              }
              if (!isOpaqueOccluder[belowId] && !isFenceBlock[belowId]) {
                emitBoxFace9(solidVBuf, solidIBuf, 1, px0, wy, pz0, px1, wy + 1.0, pz1, 0.375, 0.625, 0.375, 0.625, tex, 0.9, 0.9, 0.9, 0.9, pl, pl, pl, pl);
              }
              for (let sf = 2; sf < 6; sf++) {
                emitBoxFace9(solidVBuf, solidIBuf, sf, px0, wy, pz0, px1, wy + 1.0, pz1, 0.375, 0.625, 0.0, 1.0, tex, 0.94, 0.94, 1.0, 1.0, pl, pl, pl, pl);
              }

              const nbPX = sampleBlock(lx + 1, ly, lz, 0);
              const nbNX = sampleBlock(lx - 1, ly, lz, 0);
              const nbPZ = sampleBlock(lx, ly, lz + 1, 0);
              const nbNZ = sampleBlock(lx, ly, lz - 1, 0);
              const railHeights = [[0.75, 0.9375], [0.375, 0.5625]];

              const emitRail = function (rx0, ry0, rz0, rx1, ry1, rz1, skipFace, uSpan) {
                for (let rf = 0; rf < 6; rf++) {
                  if (rf === skipFace) continue;
                  const uMax = (rf === 2 || rf === 3) ? (rz1 - rz0) : (rf === 4 || rf === 5 ? (rx1 - rx0) : uSpan);
                  const vMax = (rf <= 1) ? (rz1 - rz0) : (ry1 - ry0);
                  emitBoxFace9(solidVBuf, solidIBuf, rf, rx0, ry0, rz0, rx1, ry1, rz1, 0.0, uMax, 0.0, vMax, tex, 0.96, 0.96, 0.96, 0.96, pl, pl, pl, pl);
                }
              };

              if (isFenceBlock[nbPX] || isDoorBlock[nbPX] || isOpaqueOccluder[nbPX]) {
                for (let ri = 0; ri < 2; ri++) {
                  emitRail(px1, wy + railHeights[ri][0], wz + 0.4375, wx + 1.0, wy + railHeights[ri][1], wz + 0.5625, 3, 0.375);
                }
              }
              if (isFenceBlock[nbNX] || isDoorBlock[nbNX] || isOpaqueOccluder[nbNX]) {
                for (let ri = 0; ri < 2; ri++) {
                  emitRail(wx, wy + railHeights[ri][0], wz + 0.4375, px0, wy + railHeights[ri][1], wz + 0.5625, 2, 0.375);
                }
              }
              if (isFenceBlock[nbPZ] || isDoorBlock[nbPZ] || isOpaqueOccluder[nbPZ]) {
                for (let ri = 0; ri < 2; ri++) {
                  emitRail(wx + 0.4375, wy + railHeights[ri][0], pz1, wx + 0.5625, wy + railHeights[ri][1], wz + 1.0, 5, 0.125);
                }
              }
              if (isFenceBlock[nbNZ] || isDoorBlock[nbNZ] || isOpaqueOccluder[nbNZ]) {
                for (let ri = 0; ri < 2; ri++) {
                  emitRail(wx + 0.4375, wy + railHeights[ri][0], wz, wx + 0.5625, wy + railHeights[ri][1], pz0, 4, 0.125);
                }
              }
              continue;
            }

            // 13. Blocky Bed: 4 wooden corner legs + mattress
            if (isBedBlock[id]) {
              const texTop = faceTexTable[id * 6 + 0];
              const texBot = faceTexTable[id * 6 + 1];
              const texSide = faceTexTable[id * 6 + 2];
              const pl = sampleLight(lx, ly, lz);
              const belowOpaque = isOpaqueOccluder[sampleBlock(lx, ly - 1, lz, BEDROCK)];

              const legOffsets = [[0, 0], [0.8125, 0], [0, 0.8125], [0.8125, 0.8125]];
              for (let li = 0; li < 4; li++) {
                const lx0 = wx + legOffsets[li][0];
                const lz0 = wz + legOffsets[li][1];
                const lx1 = lx0 + 0.1875;
                const lz1 = lz0 + 0.1875;
                if (!belowOpaque) {
                  emitBoxFace9(solidVBuf, solidIBuf, 1, lx0, wy, lz0, lx1, wy + 0.1875, lz1, 0.0, 0.1875, 0.0, 0.1875, texBot, 0.85, 0.85, 0.85, 0.85, pl, pl, pl, pl);
                }
                for (let sf = 2; sf < 6; sf++) {
                  emitBoxFace9(solidVBuf, solidIBuf, sf, lx0, wy, lz0, lx1, wy + 0.1875, lz1, 0.0, 0.1875, 0.8125, 1.0, texBot, 0.86, 0.86, 0.94, 0.94, pl, pl, pl, pl);
                }
              }

              const my0 = wy + 0.1875, my1 = wy + 0.5625;
              emitBoxFace9(solidVBuf, solidIBuf, 0, wx, my0, wz, wx + 1.0, my1, wz + 1.0, 0.0, 1.0, 0.0, 1.0, texTop, 1.0, 1.0, 1.0, 1.0, pl, pl, pl, pl);
              emitBoxFace9(solidVBuf, solidIBuf, 1, wx, my0, wz, wx + 1.0, my1, wz + 1.0, 0.0, 1.0, 0.0, 1.0, texBot, 0.86, 0.86, 0.86, 0.86, pl, pl, pl, pl);
              for (let sf = 2; sf < 6; sf++) {
                const face = FACES[sf];
                const nid = sampleBlock(lx + face.nx, ly, lz + face.nz, 0);
                if (isOpaqueOccluder[nid]) continue;
                const fl = maxPackedLight(pl, sampleLight(lx + face.nx, ly, lz + face.nz));
                emitBoxFace9(solidVBuf, solidIBuf, sf, wx, my0, wz, wx + 1.0, my1, wz + 1.0, 0.0, 1.0, 0.0, 0.6875, texSide, 0.94, 0.94, 1.0, 1.0, fl, fl, fl, fl);
              }
              continue;
            }

            // 13a. Anvil: stepped base + narrow waist + wider top rotated by meta & 3
            if (id === ANVIL) {
              const alongX = (m & 2) === 0; // 0/1 (+Z/-Z) -> X long axis; 2/3 (-X/+X) -> Z long axis
              const emitAnvilTier = function (u0, y0, v0, u1, y1, v1, topTex, skipMask) {
                const bx0 = alongX ? u0 : v0;
                const bx1 = alongX ? u1 : v1;
                const bz0 = alongX ? v0 : u0;
                const bz1 = alongX ? v1 : u1;
                const faces = [topTex, TEX_ANVIL_SIDE, TEX_ANVIL_SIDE, TEX_ANVIL_SIDE, TEX_ANVIL_SIDE, TEX_ANVIL_SIDE];
                emitSubBoxSolid(lx, ly, lz, wx, wy, wz, bx0, y0, bz0, bx1, y1, bz1, faces, skipMask, 0);
              };
              emitAnvilTier(0.125,  0.0,    0.125,  0.875,  0.25,   0.875,  TEX_ANVIL_SIDE, 0);       // Bottom base 12x4x12
              emitAnvilTier(0.1875, 0.25,   0.25,   0.8125, 0.3125, 0.75,   TEX_ANVIL_SIDE, 1 << 1);  // Stepped tier 10x1x8
              emitAnvilTier(0.25,   0.3125, 0.375,  0.75,   0.625,  0.625,  TEX_ANVIL_SIDE, 3);       // Narrow waist 8x5x4
              emitAnvilTier(0.0,    0.625,  0.1875, 1.0,    1.0,    0.8125, TEX_ANVIL_TOP,  0);       // Wider top head 16x6x10
              continue;
            }

            // 13b. Brewing Stand: stone base + central rod + 3 angled arms + 0..3 translucent potion bottles
            if (id === BREWING_STAND) {
              const baseL = sampleLight(lx, ly, lz);
              const plBase = (baseL & 240) | Math.max(baseL & 15, 2);
              const plRod = (baseL & 240) | Math.max(baseL & 15, 7);
              const plBottle = (baseL & 240) | Math.max(baseL & 15, 6);

              // Stone base pads (central hub + 3 tripod feet)
              emitSubBoxSolid(lx, ly, lz, wx, wy, wz, 0.3125, 0.0, 0.3125, 0.6875, 0.125, 0.6875, TEX_BREWING_BASE, 0, 1);
              emitSubBoxSolid(lx, ly, lz, wx, wy, wz, 0.5625, 0.0, 0.34375, 0.9375, 0.125, 0.65625, TEX_BREWING_BASE, 0, 1);
              emitSubBoxSolid(lx, ly, lz, wx, wy, wz, 0.125,  0.0, 0.5625,  0.4375, 0.125, 0.875,   TEX_BREWING_BASE, 0, 1);
              emitSubBoxSolid(lx, ly, lz, wx, wy, wz, 0.125,  0.0, 0.125,   0.4375, 0.125, 0.4375,  TEX_BREWING_BASE, 0, 1);

              // Central vertical blaze rod
              for (let rf = 0; rf < 6; rf++) {
                if (rf === 1) continue;
                emitBoxFace9(
                  solidVBuf, solidIBuf, rf,
                  wx + 0.4375, wy + 0.125, wz + 0.4375,
                  wx + 0.5625, wy + 0.875, wz + 0.5625,
                  0.4375, 0.5625, 0.125, 0.875,
                  TEX_BREWING_STAND, 1.0, 1.0, 1.0, 1.0, plRod, plRod, plRod, plRod
                );
              }

              // 3 angled arms + optional translucent potion bottles (meta & 7)
              const bottleSlots = [
                [0.75,    0.50],
                [0.28125, 0.71875],
                [0.28125, 0.28125],
              ];
              for (let bi = 0; bi < 3; bi++) {
                const bcx = wx + bottleSlots[bi][0];
                const bcz = wz + bottleSlots[bi][1];
                // Angled arm sloping from bottle holder up to central rod
                emitTiltedPost9(
                  solidVBuf, solidIBuf,
                  bcx, wy + 0.52, bcz,
                  wx + 0.5, wy + 0.74, wz + 0.5,
                  0.035, TEX_BREWING_STAND,
                  0.4, 0.6, 0.125, 0.5, 0.4, 0.6,
                  plBase, true
                );
                // Translucent potion bottle when slot bit is set
                if ((m & (1 << bi)) !== 0) {
                  for (let bf = 0; bf < 6; bf++) {
                    const topF = bf === 0 ? 1.0 : 0.0;
                    // Potion flask body
                    emitTransBoxFace8(
                      transVBuf, transIBuf, bf,
                      bcx - 0.11, wy + 0.13, bcz - 0.11,
                      bcx + 0.11, wy + 0.40, bcz + 0.11,
                      0.15, 0.85, 0.15, 0.85,
                      TEX_ICE, topF, plBottle
                    );
                    // Glass bottle neck
                    if (bf !== 1) {
                      emitTransBoxFace8(
                        transVBuf, transIBuf, bf,
                        bcx - 0.055, wy + 0.40, bcz - 0.055,
                        bcx + 0.055, wy + 0.52, bcz + 0.055,
                        0.3, 0.7, 0.2, 0.8,
                        TEX_GLASS, topF, plBottle
                      );
                    }
                  }
                }
              }
              continue;
            }

            // 13c. Wither Skull Block: 8/16 cube head oriented by meta & 3
            if (id === WITHER_SKULL_BLOCK) {
              const frontFace = FACING_TO_FACE[m & 3];
              const pl = sampleLight(lx, ly, lz);
              const x0 = wx + 0.25, x1 = wx + 0.75;
              const y0 = wy,        y1 = wy + 0.5;
              const z0 = wz + 0.25, z1 = wz + 0.75;
              for (let f = 0; f < 6; f++) {
                if (f === 1 && isOpaqueOccluder[sampleBlock(lx, ly - 1, lz, BEDROCK)]) continue;
                const face = FACES[f];
                const fl = maxPackedLight(pl, sampleLight(lx + face.nx, ly + face.ny, lz + face.nz));
                const tex = (f === frontFace) ? TEX_WITHER_SKULL_FRONT : TEX_WITHER_SKULL_SIDE;
                emitBoxFace9(
                  solidVBuf, solidIBuf, f,
                  x0, y0, z0, x1, y1, z1,
                  0.0, 1.0, 0.0, 1.0,
                  tex, 0.94, 0.94, 1.0, 1.0, fl, fl, fl, fl
                );
              }
              continue;
            }

            // 13d. Piston & Sticky Piston: 6-way facing, retracted full cube vs extended 12/16 base
            if (id === PISTON || id === STICKY_PISTON) {
              const isSticky = (id === STICKY_PISTON);
              const facing = (m & 7) % 6;
              const extended = (m & 8) !== 0;
              const frontFace = PISTON_FACING_TO_FACE[facing];
              const backFace = OPPOSITE_FACE[frontFace];
              const pFaces = [TEX_PISTON_SIDE, TEX_PISTON_SIDE, TEX_PISTON_SIDE, TEX_PISTON_SIDE, TEX_PISTON_SIDE, TEX_PISTON_SIDE];
              pFaces[frontFace] = extended ? TEX_PISTON_INNER : (isSticky ? TEX_PISTON_TOP_STICKY : TEX_PISTON_TOP);
              pFaces[backFace] = TEX_PISTON_BOTTOM;

              let bx0 = 0.0, by0 = 0.0, bz0 = 0.0;
              let bx1 = 1.0, by1 = 1.0, bz1 = 1.0;
              if (extended) {
                if (frontFace === 0) by1 = 0.75;
                else if (frontFace === 1) by0 = 0.25;
                else if (frontFace === 2) bx1 = 0.75;
                else if (frontFace === 3) bx0 = 0.25;
                else if (frontFace === 4) bz1 = 0.75;
                else bz0 = 0.25;
              }
              emitSubBoxSolid(lx, ly, lz, wx, wy, wz, bx0, by0, bz0, bx1, by1, bz1, pFaces, 0, 0);
              continue;
            }

            // 13e. Piston Head: 4/16 plate + 4/16 connecting shaft (sticky texture when meta & 8)
            if (id === PISTON_HEAD) {
              const isSticky = (m & 8) !== 0;
              const facing = (m & 7) % 6;
              const frontFace = PISTON_FACING_TO_FACE[facing];
              const backFace = OPPOSITE_FACE[frontFace];
              const headFaces = [TEX_PISTON_SIDE, TEX_PISTON_SIDE, TEX_PISTON_SIDE, TEX_PISTON_SIDE, TEX_PISTON_SIDE, TEX_PISTON_SIDE];
              headFaces[frontFace] = isSticky ? TEX_PISTON_TOP_STICKY : TEX_PISTON_TOP;
              headFaces[backFace] = TEX_PISTON_TOP;

              // 4/16 plate positioned at front edge of cell
              let px0 = 0.0, py0 = 0.0, pz0 = 0.0;
              let px1 = 1.0, py1 = 1.0, pz1 = 1.0;
              // 4/16 shaft extending back 12/16 + 4/16 into piston body
              let sx0 = 0.375, sy0 = 0.375, sz0 = 0.375;
              let sx1 = 0.625, sy1 = 0.625, sz1 = 0.625;
              if (frontFace === 0) { py0 = 0.75; sy0 = -0.25; sy1 = 0.75; }
              else if (frontFace === 1) { py1 = 0.25; sy0 = 0.25; sy1 = 1.25; }
              else if (frontFace === 2) { px0 = 0.75; sx0 = -0.25; sx1 = 0.75; }
              else if (frontFace === 3) { px1 = 0.25; sx0 = 0.25; sx1 = 1.25; }
              else if (frontFace === 4) { pz0 = 0.75; sz0 = -0.25; sz1 = 0.75; }
              else { pz1 = 0.25; sz0 = 0.25; sz1 = 1.25; }

              emitSubBoxSolid(lx, ly, lz, wx, wy, wz, px0, py0, pz0, px1, py1, pz1, headFaces, 0, 0);

              const pl = sampleLight(lx, ly, lz);
              for (let sf = 0; sf < 6; sf++) {
                if (sf === frontFace) continue;
                emitBoxFace9(
                  solidVBuf, solidIBuf, sf,
                  wx + sx0, wy + sy0, wz + sz0,
                  wx + sx1, wy + sy1, wz + sz1,
                  0.0, 1.0, 0.0, 0.25,
                  TEX_PISTON_TOP, 0.94, 0.94, 1.0, 1.0, pl, pl, pl, pl
                );
              }
              continue;
            }

            // 13f. Redstone Repeater: 2/16 slab oriented by meta & 3, fixed front + delay rear torches, lit/unlit
            if (id === REPEATER) {
              const facing = m & 3; // 0:+Z, 1:-Z, 2:-X, 3:+X
              const delay = (m >> 2) & 3;
              const powered = (m & 16) !== 0;
              const baseL = sampleLight(lx, ly, lz);
              const pl = powered ? ((baseL & 240) | Math.max(baseL & 15, 9)) : baseL;
              const plTorch = powered ? ((baseL & 240) | Math.max(baseL & 15, 13)) : baseL;
              const topTex = powered ? TEX_REPEATER_ON : TEX_REPEATER_OFF;
              const torchTex = powered ? TEX_RS_TORCH_ON : TEX_RS_TORCH_OFF;

              // 2/16 stone base slab (bottom + 4 sides)
              if (!isOpaqueOccluder[sampleBlock(lx, ly - 1, lz, BEDROCK)]) {
                emitBoxFace9(solidVBuf, solidIBuf, 1, wx, wy, wz, wx + 1, wy + 0.125, wz + 1, 0, 1, 0, 1, TEX_STONE, 0.88, 0.88, 0.88, 0.88, baseL, baseL, baseL, baseL);
              }
              for (let sf = 2; sf < 6; sf++) {
                const face = FACES[sf];
                if (isOpaqueOccluder[sampleBlock(lx + face.nx, ly, lz + face.nz, BEDROCK)]) continue;
                emitBoxFace9(solidVBuf, solidIBuf, sf, wx, wy, wz, wx + 1, wy + 0.125, wz + 1, 0, 1, 0.875, 1.0, TEX_STONE, 0.94, 0.94, 1.0, 1.0, baseL, baseL, baseL, baseL);
              }

              // Rotated top circuit texture oriented by facing
              let ru0 = 0, rv0 = 0, ru1 = 1, rv1 = 0, ru2 = 1, rv2 = 1, ru3 = 0, rv3 = 1;
              if (facing === 1) { ru0 = 1; rv0 = 1; ru1 = 0; rv1 = 1; ru2 = 0; rv2 = 0; ru3 = 1; rv3 = 0; }
              else if (facing === 2) { ru0 = 0; rv0 = 1; ru1 = 0; rv1 = 0; ru2 = 1; rv2 = 0; ru3 = 1; rv3 = 1; }
              else if (facing === 3) { ru0 = 1; rv0 = 0; ru1 = 1; rv1 = 1; ru2 = 0; rv2 = 1; ru3 = 0; rv3 = 0; }
              emitLitQuad9(
                solidVBuf, solidIBuf, FACES[0],
                wx, wy + 0.125, wz, wx + 1, wy + 0.125, wz,
                wx + 1, wy + 0.125, wz + 1, wx, wy + 0.125, wz + 1,
                ru0, rv0, ru1, rv1, ru2, rv2, ru3, rv3,
                topTex, 1.0, 1.0, 1.0, 1.0, pl, pl, pl, pl
              );

              // Front fixed torch + rear delay-shifted torch
              const fx = facing === 3 ? 1 : (facing === 2 ? -1 : 0);
              const fz = facing === 0 ? 1 : (facing === 1 ? -1 : 0);
              const tPositions = [0.3125, 0.0625 - delay * 0.125];
              for (let ti = 0; ti < 2; ti++) {
                const tcx = wx + 0.5 + fx * tPositions[ti];
                const tcz = wz + 0.5 + fz * tPositions[ti];
                emitBoxFace9(cutoutVBuf, cutoutIBuf, 0, tcx - 0.0625, wy + 0.125, tcz - 0.0625, tcx + 0.0625, wy + 0.4375, tcz + 0.0625, 0.4375, 0.5625, 0.25, 0.375, torchTex, 1, 1, 1, 1, plTorch, plTorch, plTorch, plTorch);
                for (let sf = 2; sf < 6; sf++) {
                  emitBoxFace9(cutoutVBuf, cutoutIBuf, sf, tcx - 0.0625, wy + 0.125, tcz - 0.0625, tcx + 0.0625, wy + 0.4375, tcz + 0.0625, 0.4375, 0.5625, 0.25, 0.75, torchTex, 1, 1, 1, 1, plTorch, plTorch, plTorch, plTorch);
                }
              }
              continue;
            }

            // 13g. Ender Chest: 14/16 inset obsidian chest box + protruding front latch
            if (id === ENDER_CHEST) {
              const facing = m & 3;
              const frontFace = FACING_TO_FACE[facing];
              const baseL = sampleLight(lx, ly, lz);
              const pl = (baseL & 240) | Math.max(baseL & 15, 7);

              const x0 = wx + 0.0625, x1 = wx + 0.9375;
              const y0 = wy,          y1 = wy + 0.875;
              const z0 = wz + 0.0625, z1 = wz + 0.9375;

              for (let f = 0; f < 6; f++) {
                const face = FACES[f];
                if (f === 1 && isOpaqueOccluder[sampleBlock(lx, ly - 1, lz, BEDROCK)]) continue;
                const tex = f <= 1 ? TEX_ENDER_CHEST_TOP : (f === frontFace ? TEX_ENDER_CHEST_FRONT : TEX_ENDER_CHEST_SIDE);
                const fl = maxPackedLight(pl, sampleLight(lx + face.nx, ly + face.ny, lz + face.nz));
                const aoBot = f >= 2 ? 0.88 : 0.95;
                emitBoxFace9(
                  solidVBuf, solidIBuf, f,
                  x0, y0, z0, x1, y1, z1,
                  0.0, 1.0, 0.0, 1.0,
                  tex, aoBot, aoBot, 1.0, 1.0, fl, fl, fl, fl
                );
              }

              // Front latch nub (2/16 wide, 4/16 tall, 1/16 deep)
              let lx0 = wx + 0.4375, lx1 = wx + 0.5625;
              let lz0 = wz + 0.4375, lz1 = wz + 0.5625;
              const ly0 = wy + 0.4375, ly1 = wy + 0.6875;
              if (frontFace === 4) { lz0 = z1; lz1 = z1 + 0.0625; }
              else if (frontFace === 5) { lz1 = z0; lz0 = z0 - 0.0625; }
              else if (frontFace === 2) { lx0 = x1; lx1 = x1 + 0.0625; }
              else { lx1 = x0; lx0 = x0 - 0.0625; }

              const latchU0 = (T.CHEST_LATCH !== undefined) ? 0.0 : 0.4375;
              const latchU1 = (T.CHEST_LATCH !== undefined) ? 1.0 : 0.5625;
              const latchV0 = (T.CHEST_LATCH !== undefined) ? 0.0 : 0.25;
              const latchV1 = (T.CHEST_LATCH !== undefined) ? 1.0 : 0.50;
              for (let lf = 0; lf < 6; lf++) {
                emitBoxFace9(
                  solidVBuf, solidIBuf, lf,
                  lx0, ly0, lz0, lx1, ly1, lz1,
                  latchU0, latchU1, latchV0, latchV1,
                  TEX_CHEST_LATCH, 1.0, 1.0, 1.0, 1.0, pl, pl, pl, pl
                );
              }
              continue;
            }

            // 13h. Lantern: 6/16 iron-framed glowing box + top cap + hanging chain when meta & 1
            if (id === LANTERN) {
              const hanging = (m & 1) !== 0;
              const yBase = hanging ? 0.0625 : 0.0;
              const pl = (sampleLight(lx, ly, lz) & 240) | 15;

              // Main 6/16 x 7/16 x 6/16 glowing body
              for (let f = 0; f < 6; f++) {
                const tex = f <= 1 ? TEX_LANTERN_TOP : TEX_LANTERN_SIDE;
                emitBoxFace9(
                  solidVBuf, solidIBuf, f,
                  wx + 0.3125, wy + yBase, wz + 0.3125,
                  wx + 0.6875, wy + yBase + 0.4375, wz + 0.6875,
                  0.0, 1.0, 0.0, 1.0,
                  tex, 1.0, 1.0, 1.0, 1.0, pl, pl, pl, pl
                );
              }
              // Top iron cap (4/16 x 2/16 x 4/16)
              for (let f = 0; f < 6; f++) {
                if (f === 1) continue;
                emitBoxFace9(
                  solidVBuf, solidIBuf, f,
                  wx + 0.375, wy + yBase + 0.4375, wz + 0.375,
                  wx + 0.625, wy + yBase + 0.5625, wz + 0.625,
                  0.25, 0.75, 0.25, 0.75,
                  TEX_LANTERN_TOP, 0.96, 0.96, 1.0, 1.0, pl, pl, pl, pl
                );
              }
              // Hanging chain links to ceiling (when meta & 1) or standing top loop
              if (hanging) {
                for (let f = 0; f < 6; f++) {
                  emitBoxFace9(solidVBuf, solidIBuf, f, wx + 0.4375, wy + 0.625, wz + 0.46875, wx + 0.5625, wy + 0.8125, wz + 0.53125, 0.35, 0.65, 0.1, 0.9, TEX_LANTERN_TOP, 0.95, 0.95, 1.0, 1.0, pl, pl, pl, pl);
                  emitBoxFace9(solidVBuf, solidIBuf, f, wx + 0.46875, wy + 0.78125, wz + 0.4375, wx + 0.53125, wy + 1.0, wz + 0.5625, 0.35, 0.65, 0.1, 0.9, TEX_LANTERN_TOP, 0.95, 0.95, 1.0, 1.0, pl, pl, pl, pl);
                }
              } else {
                for (let f = 0; f < 6; f++) {
                  if (f === 1) continue;
                  emitBoxFace9(solidVBuf, solidIBuf, f, wx + 0.4375, wy + 0.5625, wz + 0.46875, wx + 0.5625, wy + 0.65625, wz + 0.53125, 0.35, 0.65, 0.35, 0.65, TEX_LANTERN_TOP, 0.95, 0.95, 1.0, 1.0, pl, pl, pl, pl);
                }
              }
              continue;
            }

            // 13i. Campfire: crossed charred logs + glowing ember/ash base + cross flame when meta & 4
            if (id === CAMPFIRE) {
              const lit = (m & 4) !== 0;
              const rot = (m & 1) !== 0;
              const baseL = sampleLight(lx, ly, lz);
              const plLog = lit ? ((baseL & 240) | 15) : baseL;
              const minLogBlk = lit ? 15 : 0;

              // 4 crossed charred logs (2 lower, 2 upper perpendicular)
              if (!rot) {
                emitSubBoxSolid(lx, ly, lz, wx, wy, wz, 0.0625, 0.0,    0.0,    0.3125, 0.25,   1.0,    TEX_CAMPFIRE_LOG, 0, minLogBlk);
                emitSubBoxSolid(lx, ly, lz, wx, wy, wz, 0.6875, 0.0,    0.0,    0.9375, 0.25,   1.0,    TEX_CAMPFIRE_LOG, 0, minLogBlk);
                emitSubBoxSolid(lx, ly, lz, wx, wy, wz, 0.0,    0.1875, 0.0625, 1.0,    0.4375, 0.3125, TEX_CAMPFIRE_LOG, 0, minLogBlk);
                emitSubBoxSolid(lx, ly, lz, wx, wy, wz, 0.0,    0.1875, 0.6875, 1.0,    0.4375, 0.9375, TEX_CAMPFIRE_LOG, 0, minLogBlk);
              } else {
                emitSubBoxSolid(lx, ly, lz, wx, wy, wz, 0.0,    0.0,    0.0625, 1.0,    0.25,   0.3125, TEX_CAMPFIRE_LOG, 0, minLogBlk);
                emitSubBoxSolid(lx, ly, lz, wx, wy, wz, 0.0,    0.0,    0.6875, 1.0,    0.25,   0.9375, TEX_CAMPFIRE_LOG, 0, minLogBlk);
                emitSubBoxSolid(lx, ly, lz, wx, wy, wz, 0.0625, 0.1875, 0.0,    0.3125, 0.4375, 1.0,    TEX_CAMPFIRE_LOG, 0, minLogBlk);
                emitSubBoxSolid(lx, ly, lz, wx, wy, wz, 0.6875, 0.1875, 0.0,    0.9375, 0.4375, 1.0,    TEX_CAMPFIRE_LOG, 0, minLogBlk);
              }

              // Ember / ash base bed
              const bedTex = lit ? TEX_CAMPFIRE_FIRE : TEX_CAMPFIRE_ASH;
              const bedL = lit ? 255 : plLog;
              emitBoxFace9(solidVBuf, solidIBuf, 0, wx + 0.1875, wy, wz + 0.1875, wx + 0.8125, wy + 0.125, wz + 0.8125, 0.15, 0.85, 0.15, 0.85, bedTex, 1, 1, 1, 1, bedL, bedL, bedL, bedL);
              for (let sf = 2; sf < 6; sf++) {
                emitBoxFace9(solidVBuf, solidIBuf, sf, wx + 0.1875, wy, wz + 0.1875, wx + 0.8125, wy + 0.125, wz + 0.8125, 0.15, 0.85, 0.75, 1.0, TEX_CAMPFIRE_ASH, 0.9, 0.9, 1, 1, plLog, plLog, plLog, plLog);
              }

              // Cross flame when lit
              if (lit) {
                ensureFloatCap(cutoutVBuf, 72);
                ensureUint32Cap(cutoutIBuf, 24);
                const d = cutoutVBuf.data;
                const idata = cutoutIBuf.data;
                let vo = cutoutVBuf.len;
                let io = cutoutIBuf.len;
                const fx0 = wx + 0.125, fx1 = wx + 0.875;
                const fz0 = wz + 0.125, fz1 = wz + 0.875;
                const fy0 = wy + 0.1875, fy1 = wy + 1.0;

                let b = (vo / 9) | 0;
                d[vo++] = fx0; d[vo++] = fy0; d[vo++] = fz0; d[vo++] = 0.02; d[vo++] = 0.98; d[vo++] = TEX_CAMPFIRE_FIRE; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = 255;
                d[vo++] = fx1; d[vo++] = fy0; d[vo++] = fz1; d[vo++] = 0.98; d[vo++] = 0.98; d[vo++] = TEX_CAMPFIRE_FIRE; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = 255;
                d[vo++] = fx1; d[vo++] = fy1; d[vo++] = fz1; d[vo++] = 0.98; d[vo++] = 0.02; d[vo++] = TEX_CAMPFIRE_FIRE; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = 255;
                d[vo++] = fx0; d[vo++] = fy1; d[vo++] = fz0; d[vo++] = 0.02; d[vo++] = 0.02; d[vo++] = TEX_CAMPFIRE_FIRE; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = 255;
                idata[io++] = b; idata[io++] = b + 1; idata[io++] = b + 2;
                idata[io++] = b; idata[io++] = b + 2; idata[io++] = b + 3;
                idata[io++] = b; idata[io++] = b + 2; idata[io++] = b + 1;
                idata[io++] = b; idata[io++] = b + 3; idata[io++] = b + 2;

                b += 4;
                d[vo++] = fx0; d[vo++] = fy0; d[vo++] = fz1; d[vo++] = 0.02; d[vo++] = 0.98; d[vo++] = TEX_CAMPFIRE_FIRE; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = 255;
                d[vo++] = fx1; d[vo++] = fy0; d[vo++] = fz0; d[vo++] = 0.98; d[vo++] = 0.98; d[vo++] = TEX_CAMPFIRE_FIRE; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = 255;
                d[vo++] = fx1; d[vo++] = fy1; d[vo++] = fz0; d[vo++] = 0.98; d[vo++] = 0.02; d[vo++] = TEX_CAMPFIRE_FIRE; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = 255;
                d[vo++] = fx0; d[vo++] = fy1; d[vo++] = fz1; d[vo++] = 0.02; d[vo++] = 0.02; d[vo++] = TEX_CAMPFIRE_FIRE; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = 255;
                idata[io++] = b; idata[io++] = b + 1; idata[io++] = b + 2;
                idata[io++] = b; idata[io++] = b + 2; idata[io++] = b + 3;
                idata[io++] = b; idata[io++] = b + 2; idata[io++] = b + 1;
                idata[io++] = b; idata[io++] = b + 3; idata[io++] = b + 2;

                cutoutVBuf.len = vo;
                cutoutIBuf.len = io;
              }
              continue;
            }

            // 13j. Oak Sign: standing post + wooden board (!(meta & 4)) or wall-mounted plaque (meta & 4)
            if (id === OAK_SIGN) {
              const facing = m & 3; // 0:+Z, 1:-Z, 2:-X, 3:+X
              const wall = (m & 4) !== 0;
              const pl = sampleLight(lx, ly, lz);

              if (!wall) {
                // Standing post (2/16 square, 9/16 tall)
                for (let f = 0; f < 6; f++) {
                  if (f === 0 || (f === 1 && isOpaqueOccluder[sampleBlock(lx, ly - 1, lz, BEDROCK)])) continue;
                  emitBoxFace9(solidVBuf, solidIBuf, f, wx + 0.4375, wy, wz + 0.4375, wx + 0.5625, wy + 0.5625, wz + 0.5625, 0.4375, 0.5625, 0.0, 0.5625, TEX_OAK_SIGN, 0.92, 0.92, 1.0, 1.0, pl, pl, pl, pl);
                }
                // Standing wooden board (14/16 wide, 7/16 tall, 2/16 thick)
                const wideX = (facing === 0 || facing === 1);
                const bx0 = wx + (wideX ? 0.0625 : 0.4375);
                const bx1 = wx + (wideX ? 0.9375 : 0.5625);
                const bz0 = wz + (wideX ? 0.4375 : 0.0625);
                const bz1 = wz + (wideX ? 0.5625 : 0.9375);
                for (let f = 0; f < 6; f++) {
                  const isBroad = wideX ? (f === 4 || f === 5) : (f === 2 || f === 3);
                  emitBoxFace9(solidVBuf, solidIBuf, f, bx0, wy + 0.5625, bz0, bx1, wy + 1.0, bz1, 0.0, isBroad ? 1.0 : 0.125, 0.0, f <= 1 ? 0.125 : 0.5, TEX_OAK_SIGN, 0.96, 0.96, 1.0, 1.0, pl, pl, pl, pl);
                }
              } else {
                // Wall-mounted wooden plaque flush against wall behind facing
                let bx0 = wx + 0.0625, bx1 = wx + 0.9375;
                let bz0 = wz + 0.0625, bz1 = wz + 0.9375;
                let skipWall = 5;
                let wideX = true;
                if (facing === 0) { bz0 = wz; bz1 = wz + 0.125; skipWall = 5; wideX = true; }
                else if (facing === 1) { bz0 = wz + 0.875; bz1 = wz + 1.0; skipWall = 4; wideX = true; }
                else if (facing === 2) { bx0 = wx + 0.875; bx1 = wx + 1.0; skipWall = 2; wideX = false; }
                else { bx0 = wx; bx1 = wx + 0.125; skipWall = 3; wideX = false; }

                for (let f = 0; f < 6; f++) {
                  if (f === skipWall) continue;
                  const isBroad = wideX ? (f === 4 || f === 5) : (f === 2 || f === 3);
                  emitBoxFace9(solidVBuf, solidIBuf, f, bx0, wy + 0.28125, bz0, bx1, wy + 0.71875, bz1, 0.0, isBroad ? 1.0 : 0.125, 0.0, f <= 1 ? 0.125 : 0.5, TEX_OAK_SIGN, 0.96, 0.96, 1.0, 1.0, pl, pl, pl, pl);
                }
              }
              continue;
            }

            // 13k. Carpet: 1/16-thick flat slab (CARPET 96 & 231..237)
            if (isCarpetBlock[id]) {
              const tex = faceTexTable[id * 6 + 0];
              let skipMask = 0;
              if (isCarpetBlock[sampleBlock(lx + 1, ly, lz, 0)]) skipMask |= (1 << 2);
              if (isCarpetBlock[sampleBlock(lx - 1, ly, lz, 0)]) skipMask |= (1 << 3);
              if (isCarpetBlock[sampleBlock(lx, ly, lz + 1, 0)]) skipMask |= (1 << 4);
              if (isCarpetBlock[sampleBlock(lx, ly, lz - 1, 0)]) skipMask |= (1 << 5);
              emitSubBoxSolid(lx, ly, lz, wx, wy, wz, 0.0, 0.0, 0.0, 1.0, 0.0625, 1.0, tex, skipMask, 0);
              continue;
            }

            // 13l. Bamboo: slender 3/16 stalk + optional leafy cross when meta & 1
            if (id === BAMBOO) {
              const pl = sampleLight(lx, ly, lz);
              const aboveId = sampleBlock(lx, ly + 1, lz, 0);
              const belowId = sampleBlock(lx, ly - 1, lz, BEDROCK);
              const bx0 = wx + 0.40625, bx1 = wx + 0.59375;
              const bz0 = wz + 0.40625, bz1 = wz + 0.59375;

              if (!isOpaqueOccluder[aboveId] && aboveId !== BAMBOO) {
                emitBoxFace9(solidVBuf, solidIBuf, 0, bx0, wy, bz0, bx1, wy + 1.0, bz1, 0.0, 1.0, 0.0, 1.0, TEX_BAMBOO_STALK, 1.0, 1.0, 1.0, 1.0, pl, pl, pl, pl);
              }
              if (!isOpaqueOccluder[belowId] && belowId !== BAMBOO) {
                emitBoxFace9(solidVBuf, solidIBuf, 1, bx0, wy, bz0, bx1, wy + 1.0, bz1, 0.0, 1.0, 0.0, 1.0, TEX_BAMBOO_STALK, 0.9, 0.9, 0.9, 0.9, pl, pl, pl, pl);
              }
              for (let sf = 2; sf < 6; sf++) {
                emitBoxFace9(solidVBuf, solidIBuf, sf, bx0, wy, bz0, bx1, wy + 1.0, bz1, 0.0, 1.0, 0.0, 1.0, TEX_BAMBOO_STALK, 0.95, 0.95, 1.0, 1.0, pl, pl, pl, pl);
              }

              if ((m & 1) !== 0) {
                ensureFloatCap(cutoutVBuf, 72);
                ensureUint32Cap(cutoutIBuf, 24);
                const d = cutoutVBuf.data;
                const idata = cutoutIBuf.data;
                let vo = cutoutVBuf.len;
                let io = cutoutIBuf.len;
                const lx0 = wx + 0.08, lx1 = wx + 0.92;
                const lz0 = wz + 0.08, lz1 = wz + 0.92;

                let b = (vo / 9) | 0;
                d[vo++] = lx0; d[vo++] = wy;       d[vo++] = lz0; d[vo++] = 0; d[vo++] = 1; d[vo++] = TEX_BAMBOO_LEAVES; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = pl;
                d[vo++] = lx1; d[vo++] = wy;       d[vo++] = lz1; d[vo++] = 1; d[vo++] = 1; d[vo++] = TEX_BAMBOO_LEAVES; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = pl;
                d[vo++] = lx1; d[vo++] = wy + 1.0; d[vo++] = lz1; d[vo++] = 1; d[vo++] = 0; d[vo++] = TEX_BAMBOO_LEAVES; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = pl;
                d[vo++] = lx0; d[vo++] = wy + 1.0; d[vo++] = lz0; d[vo++] = 0; d[vo++] = 0; d[vo++] = TEX_BAMBOO_LEAVES; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = pl;
                idata[io++] = b; idata[io++] = b + 1; idata[io++] = b + 2;
                idata[io++] = b; idata[io++] = b + 2; idata[io++] = b + 3;
                idata[io++] = b; idata[io++] = b + 2; idata[io++] = b + 1;
                idata[io++] = b; idata[io++] = b + 3; idata[io++] = b + 2;

                b += 4;
                d[vo++] = lx0; d[vo++] = wy;       d[vo++] = lz1; d[vo++] = 0; d[vo++] = 1; d[vo++] = TEX_BAMBOO_LEAVES; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = pl;
                d[vo++] = lx1; d[vo++] = wy;       d[vo++] = lz0; d[vo++] = 1; d[vo++] = 1; d[vo++] = TEX_BAMBOO_LEAVES; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = pl;
                d[vo++] = lx1; d[vo++] = wy + 1.0; d[vo++] = lz0; d[vo++] = 1; d[vo++] = 0; d[vo++] = TEX_BAMBOO_LEAVES; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = pl;
                d[vo++] = lx0; d[vo++] = wy + 1.0; d[vo++] = lz1; d[vo++] = 0; d[vo++] = 0; d[vo++] = TEX_BAMBOO_LEAVES; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = pl;
                idata[io++] = b; idata[io++] = b + 1; idata[io++] = b + 2;
                idata[io++] = b; idata[io++] = b + 2; idata[io++] = b + 3;
                idata[io++] = b; idata[io++] = b + 2; idata[io++] = b + 1;
                idata[io++] = b; idata[io++] = b + 3; idata[io++] = b + 2;

                cutoutVBuf.len = vo;
                cutoutIBuf.len = io;
              }
              continue;
            }

            // 13m. Panes & Iron Bars: auto-connecting 2/16-thick central post + N/S/E/W arms
            if (isPaneBlock[id]) {
              const isTransPane = (id === GLASS_PANE);
              const tex = isTransPane ? TEX_GLASS : TEX_IRON_BARS;
              const pl = sampleLight(lx, ly, lz);

              const nbPX = sampleBlock(lx + 1, ly, lz, 0);
              const nbNX = sampleBlock(lx - 1, ly, lz, 0);
              const nbPZ = sampleBlock(lx, ly, lz + 1, 0);
              const nbNZ = sampleBlock(lx, ly, lz - 1, 0);
              const aboveId = sampleBlock(lx, ly + 1, lz, 0);
              const belowId = sampleBlock(lx, ly - 1, lz, BEDROCK);

              const cPX = isOpaqueOccluder[nbPX] || isPaneBlock[nbPX] || nbPX === GLASS || isSolidWallBlock[nbPX];
              const cNX = isOpaqueOccluder[nbNX] || isPaneBlock[nbNX] || nbNX === GLASS || isSolidWallBlock[nbNX];
              const cPZ = isOpaqueOccluder[nbPZ] || isPaneBlock[nbPZ] || nbPZ === GLASS || isSolidWallBlock[nbPZ];
              const cNZ = isOpaqueOccluder[nbNZ] || isPaneBlock[nbNZ] || nbNZ === GLASS || isSolidWallBlock[nbNZ];

              const skipTop = (aboveId === id || isOpaqueOccluder[aboveId]) ? (1 << 0) : 0;
              const skipBot = (belowId === id || isOpaqueOccluder[belowId]) ? (1 << 1) : 0;
              const baseSkip = skipTop | skipBot;

              const emitPaneBox = function (px0, pz0, px1, pz1, skipMask) {
                for (let pf = 0; pf < 6; pf++) {
                  if (skipMask & (1 << pf)) continue;
                  let uMin, uMax, vTop, vBot;
                  if (pf <= 1) {
                    uMin = px0; uMax = px1; vTop = pz0; vBot = pz1;
                  } else if (pf === 2 || pf === 3) {
                    uMin = pz0; uMax = pz1; vTop = 0.0; vBot = 1.0;
                  } else {
                    uMin = px0; uMax = px1; vTop = 0.0; vBot = 1.0;
                  }
                  if (isTransPane) {
                    emitTransBoxFace8(
                      transVBuf, transIBuf, pf,
                      wx + px0, wy, wz + pz0, wx + px1, wy + 1.0, wz + pz1,
                      uMin, uMax, vTop, vBot,
                      tex, pf === 0 ? 1.0 : 0.0, pl
                    );
                  } else {
                    emitBoxFace9(
                      cutoutVBuf, cutoutIBuf, pf,
                      wx + px0, wy, wz + pz0, wx + px1, wy + 1.0, wz + pz1,
                      uMin, uMax, vTop, vBot,
                      tex, 0.96, 0.96, 1.0, 1.0, pl, pl, pl, pl
                    );
                  }
                }
              };

              if ((cPX || cNX) && !cPZ && !cNZ) {
                let sm = baseSkip;
                if (cPX && (nbPX === id || (isTransPane && nbPX === GLASS) || isOpaqueOccluder[nbPX])) sm |= (1 << 2);
                if (cNX && (nbNX === id || (isTransPane && nbNX === GLASS) || isOpaqueOccluder[nbNX])) sm |= (1 << 3);
                emitPaneBox(cNX ? 0.0 : 0.4375, 0.4375, cPX ? 1.0 : 0.5625, 0.5625, sm);
              } else if ((cPZ || cNZ) && !cPX && !cNX) {
                let sm = baseSkip;
                if (cPZ && (nbPZ === id || (isTransPane && nbPZ === GLASS) || isOpaqueOccluder[nbPZ])) sm |= (1 << 4);
                if (cNZ && (nbNZ === id || (isTransPane && nbNZ === GLASS) || isOpaqueOccluder[nbNZ])) sm |= (1 << 5);
                emitPaneBox(0.4375, cNZ ? 0.0 : 0.4375, 0.5625, cPZ ? 1.0 : 0.5625, sm);
              } else {
                let postSkip = baseSkip;
                if (cPX) postSkip |= (1 << 2);
                if (cNX) postSkip |= (1 << 3);
                if (cPZ) postSkip |= (1 << 4);
                if (cNZ) postSkip |= (1 << 5);
                emitPaneBox(0.4375, 0.4375, 0.5625, 0.5625, postSkip);

                if (cPX) {
                  const sm = baseSkip | (1 << 3) | ((nbPX === id || (isTransPane && nbPX === GLASS) || isOpaqueOccluder[nbPX]) ? (1 << 2) : 0);
                  emitPaneBox(0.5625, 0.4375, 1.0, 0.5625, sm);
                }
                if (cNX) {
                  const sm = baseSkip | (1 << 2) | ((nbNX === id || (isTransPane && nbNX === GLASS) || isOpaqueOccluder[nbNX]) ? (1 << 3) : 0);
                  emitPaneBox(0.0, 0.4375, 0.4375, 0.5625, sm);
                }
                if (cPZ) {
                  const sm = baseSkip | (1 << 5) | ((nbPZ === id || (isTransPane && nbPZ === GLASS) || isOpaqueOccluder[nbPZ]) ? (1 << 4) : 0);
                  emitPaneBox(0.4375, 0.5625, 0.5625, 1.0, sm);
                }
                if (cNZ) {
                  const sm = baseSkip | (1 << 4) | ((nbNZ === id || (isTransPane && nbNZ === GLASS) || isOpaqueOccluder[nbNZ]) ? (1 << 5) : 0);
                  emitPaneBox(0.4375, 0.0, 0.5625, 0.4375, sm);
                }
              }
              continue;
            }

            if (!isCutoutBlock[id]) continue;

            // 14. 2-Block-Tall Metadata-Driven Oak Door (lower/upper + 4 facings + open swing)
            if (isDoorBlock[id]) {
              const tex = faceTexTable[id * 6 + 2];
              const baseL = sampleLight(lx, ly, lz);
              const isOpen = (id === OAK_DOOR_OPEN);
              const hasAboveDoor = isDoorBlock[sampleBlock(lx, ly + 1, lz, 0)] !== 0;
              const hasBelowDoor = isDoorBlock[sampleBlock(lx, ly - 1, lz, 0)] !== 0;
              const isUpper = ((m & 4) !== 0) || (hasBelowDoor && !hasAboveDoor);
              const isTwoTall = isUpper || hasAboveDoor || hasBelowDoor;

              let dx0, dx1, dz0, dz1, spansZ;
              if (m !== 0 || isTwoTall) {
                const facing = m & 3; // 0:+Z, 1:-Z, 2:-X, 3:+X
                if (facing === 0) {
                  spansZ = isOpen;
                  dx0 = wx; dx1 = isOpen ? (wx + 0.1875) : (wx + 1.0);
                  dz0 = wz; dz1 = isOpen ? (wz + 1.0) : (wz + 0.1875);
                } else if (facing === 1) {
                  spansZ = isOpen;
                  dx0 = isOpen ? (wx + 0.8125) : wx; dx1 = wx + 1.0;
                  dz0 = isOpen ? wz : (wz + 0.8125); dz1 = wz + 1.0;
                } else if (facing === 2) {
                  spansZ = !isOpen;
                  dx0 = isOpen ? wx : (wx + 0.8125); dx1 = wx + 1.0;
                  dz0 = wz; dz1 = isOpen ? (wz + 0.1875) : (wz + 1.0);
                } else {
                  spansZ = !isOpen;
                  dx0 = wx; dx1 = isOpen ? (wx + 1.0) : (wx + 0.1875);
                  dz0 = isOpen ? (wz + 0.8125) : wz; dz1 = wz + 1.0;
                }
              } else {
                // Legacy v1/v2 1-block door without metadata
                const wallX = isSolidWallBlock[sampleBlock(lx - 1, ly, lz, 0)] || isSolidWallBlock[sampleBlock(lx + 1, ly, lz, 0)];
                const wallZ = isSolidWallBlock[sampleBlock(lx, ly, lz - 1, 0)] || isSolidWallBlock[sampleBlock(lx, ly, lz + 1, 0)];
                const closedSpansZ = wallZ && !wallX;
                spansZ = isOpen ? !closedSpansZ : closedSpansZ;
                dx0 = wx;
                dx1 = spansZ ? (wx + 0.1875) : (wx + 1.0);
                dz0 = wz;
                dz1 = spansZ ? (wz + 1.0) : (wz + 0.1875);
              }

              const vTop = isTwoTall ? (isUpper ? 0.0 : 0.5) : 0.0;
              const vBot = isTwoTall ? (isUpper ? 0.5 : 1.0) : 1.0;

              for (let f = 0; f < 6; f++) {
                if (f === 0 && hasAboveDoor) continue;
                if (f === 1 && hasBelowDoor) continue;
                const face = FACES[f];
                const fl = maxPackedLight(baseL, sampleLight(lx + face.nx, ly + face.ny, lz + face.nz));
                if (f === 0 || f === 1) {
                  emitBoxFace9(cutoutVBuf, cutoutIBuf, f, dx0, wy, dz0, dx1, wy + 1.0, dz1, 0.0, 0.125, 0.0, 0.125, tex, 1.0, 1.0, 1.0, 1.0, fl, fl, fl, fl);
                } else {
                  const isBroad = spansZ ? (f === 2 || f === 3) : (f === 4 || f === 5);
                  const uMax = isBroad ? 1.0 : 0.125;
                  emitBoxFace9(cutoutVBuf, cutoutIBuf, f, dx0, wy, dz0, dx1, wy + 1.0, dz1, 0.0, uMax, vTop, vBot, tex, 1.0, 1.0, 1.0, 1.0, fl, fl, fl, fl);
                }
              }
              continue;
            }

            // 15. 4-Stage Wheat Crops (# hash pattern rooted cleanly onto 0.9375 farmland)
            if (id === WHEAT) {
              const stage = m & 3;
              const tex = TEX_WHEAT_0 + stage;
              const pl = sampleLight(lx, ly, lz);
              const y0 = wy - 0.0625;
              const y1 = wy + 0.9375;

              ensureFloatCap(cutoutVBuf, 144);
              ensureUint32Cap(cutoutIBuf, 48);
              const d = cutoutVBuf.data;
              const idata = cutoutIBuf.data;
              let vo = cutoutVBuf.len;
              let io = cutoutIBuf.len;

              const pushCropPlane = function (ax, az, bx, bz) {
                const b = (vo / 9) | 0;
                d[vo++] = ax; d[vo++] = y0; d[vo++] = az; d[vo++] = 0; d[vo++] = 1; d[vo++] = tex; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = pl;
                d[vo++] = bx; d[vo++] = y0; d[vo++] = bz; d[vo++] = 1; d[vo++] = 1; d[vo++] = tex; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = pl;
                d[vo++] = bx; d[vo++] = y1; d[vo++] = bz; d[vo++] = 1; d[vo++] = 0; d[vo++] = tex; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = pl;
                d[vo++] = ax; d[vo++] = y1; d[vo++] = az; d[vo++] = 0; d[vo++] = 0; d[vo++] = tex; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = pl;
                idata[io++] = b; idata[io++] = b + 1; idata[io++] = b + 2;
                idata[io++] = b; idata[io++] = b + 2; idata[io++] = b + 3;
                idata[io++] = b; idata[io++] = b + 2; idata[io++] = b + 1;
                idata[io++] = b; idata[io++] = b + 3; idata[io++] = b + 2;
              };

              pushCropPlane(wx + 0.25, wz,        wx + 0.25, wz + 1.0);
              pushCropPlane(wx + 0.75, wz,        wx + 0.75, wz + 1.0);
              pushCropPlane(wx,        wz + 0.25, wx + 1.0,  wz + 0.25);
              pushCropPlane(wx,        wz + 0.75, wx + 1.0,  wz + 0.75);

              cutoutVBuf.len = vo;
              cutoutIBuf.len = io;
              continue;
            }

            // 16. Redstone Dust Wire (auto-connecting center + arms + climb-up strips, power brightness tint)
            if (id === REDSTONE_WIRE) {
              const power = m & 15;
              const tint15 = redstonePowerTint15[power];
              const baseL = sampleLight(lx, ly, lz);
              const boostBlk = power > 0 ? Math.min(15, Math.max(baseL & 15, 5 + ((power * 9) >> 4))) : (baseL & 15);
              const pl = packLightTint((baseL & 240) | boostBlk, tint15);
              const aboveClear = !isOpaqueOccluder[sampleBlock(lx, ly + 1, lz, 0)];

              const connDir = function (dx, dz) {
                const nb = sampleBlock(lx + dx, ly, lz + dz, 0);
                if (isRedstoneConnect[nb]) return 1; // level connection
                if (aboveClear && isOpaqueOccluder[nb] && sampleBlock(lx + dx, ly + 1, lz + dz, 0) === REDSTONE_WIRE) return 2; // step-up
                if (!isOpaqueOccluder[nb] && sampleBlock(lx + dx, ly - 1, lz + dz, 0) === REDSTONE_WIRE) return 1; // step-down
                return 0;
              };

              const cPX = connDir(1, 0);
              const cNX = connDir(-1, 0);
              const cPZ = connDir(0, 1);
              const cNZ = connDir(0, -1);
              const wyFlat = wy + 0.016;
              const faceTop = FACES[0];

              // Center dot (always emitted)
              emitLitQuad9(
                cutoutVBuf, cutoutIBuf, faceTop,
                wx + 0.25, wyFlat, wz + 0.25,
                wx + 0.75, wyFlat, wz + 0.25,
                wx + 0.75, wyFlat, wz + 0.75,
                wx + 0.25, wyFlat, wz + 0.75,
                0.25, 0.25, 0.75, 0.25, 0.75, 0.75, 0.25, 0.75,
                TEX_RS_DOT, 1, 1, 1, 1, pl, pl, pl, pl
              );

              // Connected arms along +Z, -Z, +X, -X
              if (cPZ) {
                emitLitQuad9(cutoutVBuf, cutoutIBuf, faceTop,
                  wx + 0.34375, wyFlat, wz + 0.5, wx + 0.65625, wyFlat, wz + 0.5,
                  wx + 0.65625, wyFlat, wz + 1.0, wx + 0.34375, wyFlat, wz + 1.0,
                  0.34375, 0.5, 0.65625, 0.5, 0.65625, 1.0, 0.34375, 1.0,
                  TEX_RS_LINE, 1, 1, 1, 1, pl, pl, pl, pl);
                if (cPZ === 2) {
                  emitLitQuad9(cutoutVBuf, cutoutIBuf, FACES[5],
                    wx + 0.34375, wy, wz + 0.984, wx + 0.65625, wy, wz + 0.984,
                    wx + 0.65625, wy + 1.0, wz + 0.984, wx + 0.34375, wy + 1.0, wz + 0.984,
                    0.65625, 1.0, 0.34375, 1.0, 0.34375, 0.0, 0.65625, 0.0,
                    TEX_RS_LINE, 1, 1, 1, 1, pl, pl, pl, pl);
                }
              }
              if (cNZ) {
                emitLitQuad9(cutoutVBuf, cutoutIBuf, faceTop,
                  wx + 0.34375, wyFlat, wz, wx + 0.65625, wyFlat, wz,
                  wx + 0.65625, wyFlat, wz + 0.5, wx + 0.34375, wyFlat, wz + 0.5,
                  0.34375, 0.0, 0.65625, 0.0, 0.65625, 0.5, 0.34375, 0.5,
                  TEX_RS_LINE, 1, 1, 1, 1, pl, pl, pl, pl);
                if (cNZ === 2) {
                  emitLitQuad9(cutoutVBuf, cutoutIBuf, FACES[4],
                    wx + 0.34375, wy, wz + 0.016, wx + 0.65625, wy, wz + 0.016,
                    wx + 0.65625, wy + 1.0, wz + 0.016, wx + 0.34375, wy + 1.0, wz + 0.016,
                    0.34375, 1.0, 0.65625, 1.0, 0.65625, 0.0, 0.34375, 0.0,
                    TEX_RS_LINE, 1, 1, 1, 1, pl, pl, pl, pl);
                }
              }
              if (cPX) {
                emitLitQuad9(cutoutVBuf, cutoutIBuf, faceTop,
                  wx + 0.5, wyFlat, wz + 0.34375, wx + 1.0, wyFlat, wz + 0.34375,
                  wx + 1.0, wyFlat, wz + 0.65625, wx + 0.5, wyFlat, wz + 0.65625,
                  0.34375, 0.5, 0.34375, 1.0, 0.65625, 1.0, 0.65625, 0.5,
                  TEX_RS_LINE, 1, 1, 1, 1, pl, pl, pl, pl);
                if (cPX === 2) {
                  emitLitQuad9(cutoutVBuf, cutoutIBuf, FACES[3],
                    wx + 0.984, wy, wz + 0.34375, wx + 0.984, wy, wz + 0.65625,
                    wx + 0.984, wy + 1.0, wz + 0.65625, wx + 0.984, wy + 1.0, wz + 0.34375,
                    0.34375, 1.0, 0.65625, 1.0, 0.65625, 0.0, 0.34375, 0.0,
                    TEX_RS_LINE, 1, 1, 1, 1, pl, pl, pl, pl);
                }
              }
              if (cNX) {
                emitLitQuad9(cutoutVBuf, cutoutIBuf, faceTop,
                  wx, wyFlat, wz + 0.34375, wx + 0.5, wyFlat, wz + 0.34375,
                  wx + 0.5, wyFlat, wz + 0.65625, wx, wyFlat, wz + 0.65625,
                  0.34375, 0.0, 0.34375, 0.5, 0.65625, 0.5, 0.65625, 0.0,
                  TEX_RS_LINE, 1, 1, 1, 1, pl, pl, pl, pl);
                if (cNX === 2) {
                  emitLitQuad9(cutoutVBuf, cutoutIBuf, FACES[2],
                    wx + 0.016, wy, wz + 0.34375, wx + 0.016, wy, wz + 0.65625,
                    wx + 0.016, wy + 1.0, wz + 0.65625, wx + 0.016, wy + 1.0, wz + 0.34375,
                    0.65625, 1.0, 0.34375, 1.0, 0.34375, 0.0, 0.65625, 0.0,
                    TEX_RS_LINE, 1, 1, 1, 1, pl, pl, pl, pl);
                }
              }
              continue;
            }

            // 17. Fire & Soul Fire: crossed diagonals + angled perimeter flame sheets, full light (15,15)
            if (isFireBlock[id]) {
              const tex = (id === SOUL_FIRE) ? TEX_SOUL_FIRE : faceTexTable[id * 6 + 2];
              const pl = 255;
              ensureFloatCap(cutoutVBuf, 216);
              ensureUint32Cap(cutoutIBuf, 72);
              const d = cutoutVBuf.data;
              const idata = cutoutIBuf.data;
              let vo = cutoutVBuf.len;
              let io = cutoutIBuf.len;

              const pushDoubleQuad = function (ax, ay, az, bx, by, bz, cx2, cy2, cz2, dx2, dy2, dz2) {
                const b = (vo / 9) | 0;
                d[vo++] = ax;  d[vo++] = ay;  d[vo++] = az;  d[vo++] = 0.01; d[vo++] = 0.99; d[vo++] = tex; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = pl;
                d[vo++] = bx;  d[vo++] = by;  d[vo++] = bz;  d[vo++] = 0.99; d[vo++] = 0.99; d[vo++] = tex; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = pl;
                d[vo++] = cx2; d[vo++] = cy2; d[vo++] = cz2; d[vo++] = 0.99; d[vo++] = 0.02; d[vo++] = tex; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = pl;
                d[vo++] = dx2; d[vo++] = dy2; d[vo++] = dz2; d[vo++] = 0.01; d[vo++] = 0.02; d[vo++] = tex; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = pl;
                idata[io++] = b; idata[io++] = b + 1; idata[io++] = b + 2;
                idata[io++] = b; idata[io++] = b + 2; idata[io++] = b + 3;
                idata[io++] = b; idata[io++] = b + 2; idata[io++] = b + 1;
                idata[io++] = b; idata[io++] = b + 3; idata[io++] = b + 2;
              };

              pushDoubleQuad(wx + 0.08, wy, wz + 0.08, wx + 0.92, wy, wz + 0.92, wx + 0.92, wy + 1.0, wz + 0.92, wx + 0.08, wy + 1.0, wz + 0.08);
              pushDoubleQuad(wx + 0.08, wy, wz + 0.92, wx + 0.92, wy, wz + 0.08, wx + 0.92, wy + 1.0, wz + 0.08, wx + 0.08, wy + 1.0, wz + 0.92);
              pushDoubleQuad(wx + 0.04, wy, wz + 0.06, wx + 0.96, wy, wz + 0.06, wx + 0.90, wy + 0.94, wz + 0.24, wx + 0.10, wy + 0.94, wz + 0.24);
              pushDoubleQuad(wx + 0.96, wy, wz + 0.94, wx + 0.04, wy, wz + 0.94, wx + 0.10, wy + 0.94, wz + 0.76, wx + 0.90, wy + 0.94, wz + 0.76);
              pushDoubleQuad(wx + 0.06, wy, wz + 0.96, wx + 0.06, wy, wz + 0.04, wx + 0.24, wy + 0.94, wz + 0.10, wx + 0.24, wy + 0.94, wz + 0.90);
              pushDoubleQuad(wx + 0.94, wy, wz + 0.04, wx + 0.94, wy, wz + 0.96, wx + 0.76, wy + 0.94, wz + 0.90, wx + 0.76, wy + 0.94, wz + 0.10);

              cutoutVBuf.len = vo;
              cutoutIBuf.len = io;
              continue;
            }

            // 18. Cross-quad flora (TALL_GRASS with biome tint, POPPY, DANDELION, SUGAR_CANE)
            if (isCrossBlock[id]) {
              const tex = faceTexTable[id * 6 + 2];
              const baseL = sampleLight(lx, ly, lz);
              const pl = (id === TALL_GRASS)
                ? packLightTint(baseL, biomeTallGrassTint15[sampleBiome(lx, lz)])
                : baseL;
              const x0 = wx + 0.15, x1 = wx + 0.85;
              const z0 = wz + 0.15, z1 = wz + 0.85;
              const y0 = wy, y1 = wy + 1.0;

              ensureFloatCap(cutoutVBuf, 72);
              ensureUint32Cap(cutoutIBuf, 24);
              const d = cutoutVBuf.data;
              const idata = cutoutIBuf.data;
              let vo = cutoutVBuf.len;
              let io = cutoutIBuf.len;
              let b = (vo / 9) | 0;

              d[vo++] = x0; d[vo++] = y0; d[vo++] = z0; d[vo++] = 0; d[vo++] = 1; d[vo++] = tex; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = pl;
              d[vo++] = x1; d[vo++] = y0; d[vo++] = z1; d[vo++] = 1; d[vo++] = 1; d[vo++] = tex; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = pl;
              d[vo++] = x1; d[vo++] = y1; d[vo++] = z1; d[vo++] = 1; d[vo++] = 0; d[vo++] = tex; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = pl;
              d[vo++] = x0; d[vo++] = y1; d[vo++] = z0; d[vo++] = 0; d[vo++] = 0; d[vo++] = tex; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = pl;
              idata[io++] = b; idata[io++] = b + 1; idata[io++] = b + 2;
              idata[io++] = b; idata[io++] = b + 2; idata[io++] = b + 3;
              idata[io++] = b; idata[io++] = b + 2; idata[io++] = b + 1;
              idata[io++] = b; idata[io++] = b + 3; idata[io++] = b + 2;

              b += 4;
              d[vo++] = x0; d[vo++] = y0; d[vo++] = z1; d[vo++] = 0; d[vo++] = 1; d[vo++] = tex; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = pl;
              d[vo++] = x1; d[vo++] = y0; d[vo++] = z0; d[vo++] = 1; d[vo++] = 1; d[vo++] = tex; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = pl;
              d[vo++] = x1; d[vo++] = y1; d[vo++] = z0; d[vo++] = 1; d[vo++] = 0; d[vo++] = tex; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = pl;
              d[vo++] = x0; d[vo++] = y1; d[vo++] = z1; d[vo++] = 0; d[vo++] = 0; d[vo++] = tex; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = pl;
              idata[io++] = b; idata[io++] = b + 1; idata[io++] = b + 2;
              idata[io++] = b; idata[io++] = b + 2; idata[io++] = b + 3;
              idata[io++] = b; idata[io++] = b + 2; idata[io++] = b + 1;
              idata[io++] = b; idata[io++] = b + 3; idata[io++] = b + 2;

              cutoutVBuf.len = vo;
              cutoutIBuf.len = io;
              continue;
            }

            // 19. 3D Floor & Angled Wall Torches (TORCH & REDSTONE_TORCH)
            if (id === TORCH || id === REDSTONE_TORCH) {
              const isRedstone = (id === REDSTONE_TORCH);
              const isUnlit = isRedstone && ((m & 8) !== 0);
              const mount = m & 7; // 0:floor, 1:-Z wall, 2:+Z wall, 3:-X wall, 4:+X wall
              const tex = isRedstone ? (isUnlit ? TEX_RS_TORCH_OFF : TEX_RS_TORCH_ON) : faceTexTable[id * 6 + 2];

              const vLight = sampleLight(lx, ly, lz);
              const sky = (vLight >> 4) & 15;
              const minTorchBlk = isRedstone ? (isUnlit ? 0 : 10) : 14;
              const blk = Math.max(vLight & 15, minTorchBlk);
              const pl = (sky << 4) | blk;

              if (mount === 1) {
                // -Z wall: anchored near z=0.06, tilts toward +Z
                emitTiltedPost9(cutoutVBuf, cutoutIBuf, wx + 0.5, wy + 0.22, wz + 0.08, wx + 0.5, wy + 0.82, wz + 0.34, 0.0625, tex, 0.4375, 0.5625, 0.25, 1.0, 0.25, 0.375, pl, true);
              } else if (mount === 2) {
                // +Z wall: anchored near z=0.94, tilts toward -Z
                emitTiltedPost9(cutoutVBuf, cutoutIBuf, wx + 0.5, wy + 0.22, wz + 0.92, wx + 0.5, wy + 0.82, wz + 0.66, 0.0625, tex, 0.4375, 0.5625, 0.25, 1.0, 0.25, 0.375, pl, true);
              } else if (mount === 3) {
                // -X wall: anchored near x=0.06, tilts toward +X
                emitTiltedPost9(cutoutVBuf, cutoutIBuf, wx + 0.08, wy + 0.22, wz + 0.5, wx + 0.34, wy + 0.82, wz + 0.5, 0.0625, tex, 0.4375, 0.5625, 0.25, 1.0, 0.25, 0.375, pl, true);
              } else if (mount === 4) {
                // +X wall: anchored near x=0.94, tilts toward -X
                emitTiltedPost9(cutoutVBuf, cutoutIBuf, wx + 0.92, wy + 0.22, wz + 0.5, wx + 0.66, wy + 0.82, wz + 0.5, 0.0625, tex, 0.4375, 0.5625, 0.25, 1.0, 0.25, 0.375, pl, true);
              } else {
                // Upright floor torch
                const tx0 = wx + 0.4375, tx1 = wx + 0.5625;
                const ty0 = wy,          ty1 = wy + 0.6875;
                const tz0 = wz + 0.4375, tz1 = wz + 0.5625;

                emitBoxFace9(
                  cutoutVBuf, cutoutIBuf, 0,
                  tx0, ty0, tz0, tx1, ty1, tz1,
                  0.4375, 0.5625, 0.25, 0.375,
                  tex, 1.0, 1.0, 1.0, 1.0, pl, pl, pl, pl
                );
                for (let sf = 2; sf < 6; sf++) {
                  emitBoxFace9(
                    cutoutVBuf, cutoutIBuf, sf,
                    tx0, ty0, tz0, tx1, ty1, tz1,
                    0.4375, 0.5625, 0.25, 1.0,
                    tex, 1.0, 1.0, 1.0, 1.0, pl, pl, pl, pl
                  );
                }
              }
              continue;
            }

            // 20. Ladder: thin panel flush against facing or adjacent solid wall
            if (id === LADDER) {
              const tex = faceTexTable[id * 6 + 2];
              const pl = sampleLight(lx, ly, lz);
              const wNZ = isSolidWallBlock[sampleBlock(lx, ly, lz - 1, 0)];
              const wPZ = isSolidWallBlock[sampleBlock(lx, ly, lz + 1, 0)];
              const wNX = isSolidWallBlock[sampleBlock(lx - 1, ly, lz, 0)];
              const wPX = isSolidWallBlock[sampleBlock(lx + 1, ly, lz, 0)];

              // Honor explicit wall metadata if non-zero, else detect supporting wall
              let side = 0; // 1:-Z, 2:+Z, 3:-X, 4:+X
              if (m > 0) {
                const f = m & 3;
                side = f === 0 ? 1 : (f === 1 ? 2 : (f === 2 ? 4 : 3));
              } else if (wNZ) side = 1;
              else if (wPZ) side = 2;
              else if (wNX) side = 3;
              else if (wPX) side = 4;

              if (side === 1) {
                emitBoxFace9(cutoutVBuf, cutoutIBuf, 4, wx, wy, wz, wx + 1, wy + 1, wz + 0.06, 0, 1, 0, 1, tex, 1, 1, 1, 1, pl, pl, pl, pl);
              } else if (side === 2) {
                emitBoxFace9(cutoutVBuf, cutoutIBuf, 5, wx, wy, wz + 0.94, wx + 1, wy + 1, wz + 1, 0, 1, 0, 1, tex, 1, 1, 1, 1, pl, pl, pl, pl);
              } else if (side === 3) {
                emitBoxFace9(cutoutVBuf, cutoutIBuf, 2, wx, wy, wz, wx + 0.06, wy + 1, wz + 1, 0, 1, 0, 1, tex, 1, 1, 1, 1, pl, pl, pl, pl);
              } else if (side === 4) {
                emitBoxFace9(cutoutVBuf, cutoutIBuf, 3, wx + 0.94, wy, wz, wx + 1, wy + 1, wz + 1, 0, 1, 0, 1, tex, 1, 1, 1, 1, pl, pl, pl, pl);
              } else {
                emitBoxFace9(cutoutVBuf, cutoutIBuf, 4, wx, wy, wz, wx + 1, wy + 1, wz + 0.06, 0, 1, 0, 1, tex, 1, 1, 1, 1, pl, pl, pl, pl);
                emitBoxFace9(cutoutVBuf, cutoutIBuf, 5, wx, wy, wz + 0.06, wx + 1, wy + 1, wz + 1, 0, 1, 0, 1, tex, 1, 1, 1, 1, pl, pl, pl, pl);
              }
              continue;
            }

            // 20a. Nether Wart: 4 cross-plant textures NETHER_WART_0..3 by meta & 3
            if (id === NETHER_WART) {
              const tex = TEX_NETHER_WART[m & 3];
              const pl = sampleLight(lx, ly, lz);
              const x0 = wx + 0.125, x1 = wx + 0.875;
              const z0 = wz + 0.125, z1 = wz + 0.875;
              const y0 = wy, y1 = wy + 1.0;

              ensureFloatCap(cutoutVBuf, 72);
              ensureUint32Cap(cutoutIBuf, 24);
              const d = cutoutVBuf.data;
              const idata = cutoutIBuf.data;
              let vo = cutoutVBuf.len;
              let io = cutoutIBuf.len;
              let b = (vo / 9) | 0;

              d[vo++] = x0; d[vo++] = y0; d[vo++] = z0; d[vo++] = 0; d[vo++] = 1; d[vo++] = tex; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = pl;
              d[vo++] = x1; d[vo++] = y0; d[vo++] = z1; d[vo++] = 1; d[vo++] = 1; d[vo++] = tex; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = pl;
              d[vo++] = x1; d[vo++] = y1; d[vo++] = z1; d[vo++] = 1; d[vo++] = 0; d[vo++] = tex; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = pl;
              d[vo++] = x0; d[vo++] = y1; d[vo++] = z0; d[vo++] = 0; d[vo++] = 0; d[vo++] = tex; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = pl;
              idata[io++] = b; idata[io++] = b + 1; idata[io++] = b + 2;
              idata[io++] = b; idata[io++] = b + 2; idata[io++] = b + 3;
              idata[io++] = b; idata[io++] = b + 2; idata[io++] = b + 1;
              idata[io++] = b; idata[io++] = b + 3; idata[io++] = b + 2;

              b += 4;
              d[vo++] = x0; d[vo++] = y0; d[vo++] = z1; d[vo++] = 0; d[vo++] = 1; d[vo++] = tex; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = pl;
              d[vo++] = x1; d[vo++] = y0; d[vo++] = z0; d[vo++] = 1; d[vo++] = 1; d[vo++] = tex; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = pl;
              d[vo++] = x1; d[vo++] = y1; d[vo++] = z0; d[vo++] = 1; d[vo++] = 0; d[vo++] = tex; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = pl;
              d[vo++] = x0; d[vo++] = y1; d[vo++] = z1; d[vo++] = 0; d[vo++] = 0; d[vo++] = tex; d[vo++] = 0; d[vo++] = 1.0; d[vo++] = pl;
              idata[io++] = b; idata[io++] = b + 1; idata[io++] = b + 2;
              idata[io++] = b; idata[io++] = b + 2; idata[io++] = b + 3;
              idata[io++] = b; idata[io++] = b + 2; idata[io++] = b + 1;
              idata[io++] = b; idata[io++] = b + 3; idata[io++] = b + 2;

              cutoutVBuf.len = vo;
              cutoutIBuf.len = io;
              continue;
            }

            // 20b. Rail & Powered Rail: flat (0=N-S, 1=E-W), sloped ramps (2..5), 90-deg curves (6..9)
            if (isRailBlock[id]) {
              const isPoweredRail = (id === POWERED_RAIL);
              const powered = isPoweredRail && ((m & 8) !== 0);
              const shape = isPoweredRail ? (m & 7) : (m & 15);
              const isCurved = !isPoweredRail && shape >= 6 && shape <= 9;
              const tex = isPoweredRail
                ? (powered ? TEX_POWERED_RAIL_ON : TEX_POWERED_RAIL_OFF)
                : (isCurved ? TEX_RAIL_CURVED : TEX_RAIL_STRAIGHT);

              const baseL = sampleLight(lx, ly, lz);
              const pl = powered ? ((baseL & 240) | Math.max(baseL & 15, 10)) : baseL;
              const yLow = wy + 0.0625;
              const yHigh = wy + 1.0625;

              let y0 = yLow, y1 = yLow, y2 = yLow, y3 = yLow;
              let u0 = 0, v0 = 0, u1 = 1, v1 = 0, u2 = 1, v2 = 1, u3 = 0, v3 = 1;

              if (shape === 1) {
                // E-W flat
                u0 = 0; v0 = 1; u1 = 0; v1 = 0; u2 = 1; v2 = 0; u3 = 1; v3 = 1;
              } else if (shape === 2) {
                // Ascending +X (East)
                y1 = yHigh; y2 = yHigh;
                u0 = 0; v0 = 1; u1 = 0; v1 = 0; u2 = 1; v2 = 0; u3 = 1; v3 = 1;
              } else if (shape === 3) {
                // Ascending -X (West)
                y0 = yHigh; y3 = yHigh;
                u0 = 0; v0 = 1; u1 = 0; v1 = 0; u2 = 1; v2 = 0; u3 = 1; v3 = 1;
              } else if (shape === 4) {
                // Ascending -Z (North)
                y0 = yHigh; y1 = yHigh;
              } else if (shape === 5) {
                // Ascending +Z (South)
                y2 = yHigh; y3 = yHigh;
              } else if (shape === 7) {
                // SW curve (+Z & -X)
                u0 = 0; v0 = 1; u1 = 0; v1 = 0; u2 = 1; v2 = 0; u3 = 1; v3 = 1;
              } else if (shape === 8) {
                // NW curve (-Z & -X)
                u0 = 1; v0 = 1; u1 = 0; v1 = 1; u2 = 0; v2 = 0; u3 = 1; v3 = 0;
              } else if (shape === 9) {
                // NE curve (-Z & +X)
                u0 = 1; v0 = 0; u1 = 1; v1 = 1; u2 = 0; v2 = 1; u3 = 0; v3 = 0;
              }
              // shape 0 (N-S flat) & shape 6 (SE curve) use default UVs (0,0)-(1,0)-(1,1)-(0,1)

              emitLitQuad9(
                cutoutVBuf, cutoutIBuf, FACES[0],
                wx,     y0, wz,
                wx + 1, y1, wz,
                wx + 1, y2, wz + 1,
                wx,     y3, wz + 1,
                u0, v0, u1, v1, u2, v2, u3, v3,
                tex, 1.0, 1.0, 1.0, 1.0, pl, pl, pl, pl
              );
              continue;
            }

            // 20c. Oak Trapdoor: 3/16 panel flat on bottom/top when closed, hinged upright when open
            if (id === OAK_TRAPDOOR) {
              const facing = m & 3; // 0:+Z, 1:-Z, 2:-X, 3:+X
              const open = (m & 4) !== 0;
              const topHalf = (m & 8) !== 0;
              const baseL = sampleLight(lx, ly, lz);

              let tx0 = wx, tx1 = wx + 1.0;
              let ty0 = wy, ty1 = wy + 1.0;
              let tz0 = wz, tz1 = wz + 1.0;

              if (!open) {
                ty0 = wy + (topHalf ? 0.8125 : 0.0);
                ty1 = wy + (topHalf ? 1.0 : 0.1875);
              } else {
                if (facing === 0) { tz1 = wz + 0.1875; }
                else if (facing === 1) { tz0 = wz + 0.8125; }
                else if (facing === 2) { tx0 = wx + 0.8125; }
                else { tx1 = wx + 0.1875; }
              }

              for (let f = 0; f < 6; f++) {
                const face = FACES[f];
                const fl = maxPackedLight(baseL, sampleLight(lx + face.nx, ly + face.ny, lz + face.nz));
                let uMin = 0.0, uMax = 1.0, vTop = 0.0, vBot = 1.0;
                if (!open) {
                  if (f >= 2) { vTop = 0.0; vBot = 0.1875; }
                } else {
                  const broadZ = (facing === 0 || facing === 1);
                  const isBroad = broadZ ? (f === 4 || f === 5) : (f === 2 || f === 3);
                  if (f <= 1) {
                    uMax = broadZ ? 1.0 : 0.1875;
                    vBot = broadZ ? 0.1875 : 1.0;
                  } else if (!isBroad) {
                    uMax = 0.1875;
                  }
                }
                emitBoxFace9(
                  cutoutVBuf, cutoutIBuf, f,
                  tx0, ty0, tz0, tx1, ty1, tz1,
                  uMin, uMax, vTop, vBot,
                  TEX_OAK_TRAPDOOR, 0.96, 0.96, 1.0, 1.0, fl, fl, fl, fl
                );
              }
              continue;
            }

            // 20d. Lily Pad: flat 1/16 quad just above bottom face with Swamp/biome tint
            if (id === LILY_PAD) {
              const baseL = sampleLight(lx, ly, lz);
              const pl = packLightTint(baseL, biomeTallGrassTint15[sampleBiome(lx, lz)]);
              const yPad = wy + 0.03125;
              emitLitQuad9(
                cutoutVBuf, cutoutIBuf, FACES[0],
                wx, yPad, wz, wx + 1, yPad, wz, wx + 1, yPad, wz + 1, wx, yPad, wz + 1,
                0.0, 0.0, 1.0, 0.0, 1.0, 1.0, 0.0, 1.0,
                TEX_LILY_PAD, 1.0, 1.0, 1.0, 1.0, pl, pl, pl, pl
              );
              continue;
            }

            // 21. Fancy leaves (OAK/JUNGLE/ACACIA biome-tinted, CHERRY fixed pink, BIRCH/SPRUCE) & generic cutout cubes
            const useOakTint = (id === OAK_LEAVES && hasGrayOakLeaves);
            const useJungleTint = (id === JUNGLE_LEAVES);
            const useAcaciaTint = (id === ACACIA_LEAVES);
            const isCherryLeaves = (id === CHERRY_LEAVES);
            const leafTintShift = (!isCherryLeaves && (useOakTint || useJungleTint || useAcaciaTint))
              ? (sampleFoliageTint15(lx, lz) << 8)
              : 0;

            for (let f = 0; f < 6; f++) {
              const face = FACES[f];
              const nid = sampleBlock(lx + face.nx, ly + face.ny, lz + face.nz, BEDROCK);
              if (isOpaqueOccluder[nid]) continue;
              const udx = face.uAxis === 0 ? 1 : 0, udy = face.uAxis === 1 ? 1 : 0, udz = face.uAxis === 2 ? 1 : 0;
              const vdx = face.vAxis === 0 ? 1 : 0, vdy = face.vAxis === 1 ? 1 : 0, vdz = face.vAxis === 2 ? 1 : 0;
              computeFaceCorners(lx + face.nx, ly + face.ny, lz + face.nz, udx, udy, udz, vdx, vdy, vdz, 0);
              const tex = useOakTint
                ? TEX_LEAVES_OAK_GRAY
                : (useJungleTint
                  ? TEX_JUNGLE_LEAVES_GRAY
                  : (useAcaciaTint
                    ? TEX_ACACIA_LEAVES_GRAY
                    : (isCherryLeaves ? TEX_CHERRY_LEAVES : faceTexTable[id * 6 + f])));
              const subBit = (nid === WATER) ? SUBMERGED_BIT : 0;
              emitBoxFace9(
                cutoutVBuf, cutoutIBuf, f,
                wx, wy, wz, wx + 1, wy + 1, wz + 1,
                0.0, 1.0, 0.0, 1.0,
                tex,
                AO_CURVE[cAO[0]], AO_CURVE[cAO[1]], AO_CURVE[cAO[2]], AO_CURVE[cAO[3]],
                subBit | leafTintShift | cLight[0],
                subBit | leafTintShift | cLight[1],
                subBit | leafTintShift | cLight[2],
                subBit | leafTintShift | cLight[3]
              );
            }
          }
        }
      }
    }

    // =========================================================================
    // PASS 3: Translucent Greedy Mesh (WATER, LAVA, GLASS, ICE) + PORTAL + END_PORTAL
    // [x, y, z, u, v, texLayer, topFlag, packedLight] - 8 floats/vert
    // =========================================================================
    if (transMaxY >= 0) {
      let hasCustomFluid = false;
      const isCustomFluidCell = function (lx, ly, lz, id) {
        if ((sampleMeta(lx, ly, lz) & 15) !== 0) return true;
        if (sampleBlock(lx, ly + 1, lz, 0) !== id) {
          for (let oz = -1; oz <= 1; oz++) {
            for (let ox = -1; ox <= 1; ox++) {
              if ((ox !== 0 || oz !== 0) && sampleBlock(lx + ox, ly + 1, lz + oz, 0) === id) {
                return true;
              }
            }
          }
        }
        return false;
      };
      const computeFluidCornerY = function (cx, cy, cz, id) {
        let sum = 0;
        let count = 0;
        for (let oz = -1; oz <= 0; oz++) {
          for (let ox = -1; ox <= 0; ox++) {
            const bx = cx + ox;
            const bz = cz + oz;
            if (sampleBlock(bx, cy + 1, bz, 0) === id) return 1.0;
            if (sampleBlock(bx, cy, bz, 0) === id) {
              const fm = sampleMeta(bx, cy, bz) & 15;
              if (fm === 0) return 0.88;
              const fh = (fm & 8) ? 0.88 : Math.max(0.11, 0.88 - (fm & 7) * 0.11);
              sum += fh;
              count++;
            }
          }
        }
        return count > 0 ? (sum / count) : 0.88;
      };

      for (let f = 0; f < 6; f++) {
        const face = FACES[f];
        const axis = face.axis, uAxis = face.uAxis, vAxis = face.vAxis;
        const nx = face.nx, ny = face.ny, nz = face.nz;
        const uSize = CHUNK_X;
        const dStart = axis === 1 ? transMinY : 0;
        const dEnd = axis === 1 ? transMaxY : (axis === 0 ? CHUNK_X - 1 : CHUNK_Z - 1);
        const vStart = vAxis === 1 ? transMinY : 0;
        const vEnd = vAxis === 1 ? transMaxY : CHUNK_Z - 1;
        const udx = uAxis === 0 ? 1 : 0, udy = uAxis === 1 ? 1 : 0, udz = uAxis === 2 ? 1 : 0;
        const vdx = vAxis === 0 ? 1 : 0, vdy = vAxis === 1 ? 1 : 0, vdz = vAxis === 2 ? 1 : 0;

        for (let d = dStart; d <= dEnd; d++) {
          let anyTrans = false;
          for (let v = vStart; v <= vEnd; v++) {
            const rowOff = v * uSize;
            for (let u = 0; u < uSize; u++) {
              pos[axis] = d; pos[uAxis] = u; pos[vAxis] = v;
              const lx = pos[0], ly = pos[1], lz = pos[2];
              const id = blocks[(ly << 8) | (lz << 4) | lx];
              if (!isTranslucentBlock[id] || isPortalBlock[id] || isEndPortalBlock[id] || isPaneBlock[id]) {
                maskA[rowOff + u] = 0;
                continue;
              }
              const fluid = isFluidBlock[id];
              if (fluid && isCustomFluidCell(lx, ly, lz, id)) {
                hasCustomFluid = true;
                maskA[rowOff + u] = 0;
                continue;
              }
              // Treat unloaded neighbor chunk as same block/fluid so no outer ocean curtain walls appear.
              const nid = sampleBlock(lx + nx, ly + ny, lz + nz, id);
              if (nid === id) {
                maskA[rowOff + u] = 0;
                continue;
              }
              // Cull coplanar fluid side/bottom faces against glass or ice to eliminate aquarium/lake z-fighting;
              // keep fluid top faces (f === 0) since the lowered water surface (0.88) sits below y+1.0.
              if (fluid && f !== 0 && (nid === GLASS || nid === ICE)) {
                maskA[rowOff + u] = 0;
                continue;
              }
              if (!(f === 0 && fluid) && isOpaqueOccluder[nid]) {
                maskA[rowOff + u] = 0;
                continue;
              }

              const topFlagBit = (f === 0 && fluid) ? 1 : 0;
              let loweredSideBit = 0;
              if (face.side && fluid) {
                const aboveId = sampleBlock(lx, ly + 1, lz, 0);
                if (aboveId !== id) loweredSideBit = 1;
              }

              const minBlk = (id === LAVA) ? 15 : 0;
              if (f === 0 && fluid && isOpaqueOccluder[nid]) {
                computeFaceCorners(lx, ly, lz, udx, udy, udz, vdx, vdy, vdz, minBlk);
              } else {
                computeFaceCorners(lx + nx, ly + ny, lz + nz, udx, udy, udz, vdx, vdy, vdz, minBlk);
              }
              const tex = faceTexTable[id * 6 + f];
              maskA[rowOff + u] = (((tex + 1) & 255) | (topFlagBit << 8) | (loweredSideBit << 9)) >>> 0;
              maskB[rowOff + u] = (cLight[0] | (cLight[1] << 8) | (cLight[2] << 16) | (cLight[3] << 24)) >>> 0;
              anyTrans = true;
            }
          }
          if (!anyTrans) continue;

          sweepGreedy(uSize, vStart, vEnd, function (a, b, u, v, w, h) {
            const tex = (a & 255) - 1;
            const topFlag = ((a >>> 8) & 1) ? 1.0 : 0.0;
            const loweredSide = ((a >>> 9) & 1) !== 0;

            const l0 = b & 255;
            const l1 = (b >>> 8) & 255;
            const l2 = (b >>> 16) & 255;
            const l3 = (b >>> 24) & 255;

            const planeD = topFlag > 0.5 ? (d + 0.88) : (d + face.off);
            const spanV = loweredSide ? (h - 0.12) : h;

            pos[axis] = planeD;
            pos[uAxis] = u;     pos[vAxis] = v;         const x0 = pos[0] + wx0, y0 = pos[1], z0 = pos[2] + wz0;
            pos[uAxis] = u + w; pos[vAxis] = v;         const x1 = pos[0] + wx0, y1 = pos[1], z1 = pos[2] + wz0;
            pos[uAxis] = u + w; pos[vAxis] = v + spanV; const x2 = pos[0] + wx0, y2 = pos[1], z2 = pos[2] + wz0;
            pos[uAxis] = u;     pos[vAxis] = v + spanV; const x3 = pos[0] + wx0, y3 = pos[1], z3 = pos[2] + wz0;

            let u0, v0, u1, v1, u2, v2, u3, v3;
            if (face.side) {
              if (face.flipU) {
                u0 = w; v0 = spanV; u1 = 0; v1 = spanV; u2 = 0; v2 = 0; u3 = w; v3 = 0;
              } else {
                u0 = 0; v0 = spanV; u1 = w; v1 = spanV; u2 = w; v2 = 0; u3 = 0; v3 = 0;
              }
            } else {
              u0 = 0; v0 = 0; u1 = w; v1 = 0; u2 = w; v2 = spanV; u3 = 0; v3 = spanV;
            }

            const base = (transVBuf.len / 8) | 0;
            ensureFloatCap(transVBuf, 32);
            const td = transVBuf.data;
            let o = transVBuf.len;
            td[o++] = x0; td[o++] = y0; td[o++] = z0; td[o++] = u0; td[o++] = v0; td[o++] = tex; td[o++] = topFlag; td[o++] = l0;
            td[o++] = x1; td[o++] = y1; td[o++] = z1; td[o++] = u1; td[o++] = v1; td[o++] = tex; td[o++] = topFlag; td[o++] = l1;
            td[o++] = x2; td[o++] = y2; td[o++] = z2; td[o++] = u2; td[o++] = v2; td[o++] = tex; td[o++] = topFlag; td[o++] = l2;
            td[o++] = x3; td[o++] = y3; td[o++] = z3; td[o++] = u3; td[o++] = v3; td[o++] = tex; td[o++] = topFlag; td[o++] = l3;
            transVBuf.len = o;

            const s0 = (l0 >> 4) + (l0 & 15);
            const s1 = (l1 >> 4) + (l1 & 15);
            const s2 = (l2 >> 4) + (l2 & 15);
            const s3 = (l3 >> 4) + (l3 & 15);
            pushQuadIndices(transIBuf, base, face.rev, s0 + s2 > s1 + s3);
          });
        }
      }

      // Sloped flowing/falling fluids (height from meta level 0..7 & falling bit 8)
      if (hasCustomFluid) {
        for (let ly = transMinY; ly <= transMaxY; ly++) {
          const yOff = ly << 8;
          for (let lz = 0; lz < CHUNK_Z; lz++) {
            const zOff = yOff | (lz << 4);
            for (let lx = 0; lx < CHUNK_X; lx++) {
              const id = blocks[zOff | lx];
              if (!isFluidBlock[id] || !isCustomFluidCell(lx, ly, lz, id)) continue;

              const wx = wx0 + lx;
              const wy = ly;
              const wz = wz0 + lz;
              const minBlk = (id === LAVA) ? 15 : 0;
              const h00 = computeFluidCornerY(lx, ly, lz, id);
              const h10 = computeFluidCornerY(lx + 1, ly, lz, id);
              const h11 = computeFluidCornerY(lx + 1, ly, lz + 1, id);
              const h01 = computeFluidCornerY(lx, ly, lz + 1, id);

              for (let ff = 0; ff < 6; ff++) {
                const face = FACES[ff];
                const nid = sampleBlock(lx + face.nx, ly + face.ny, lz + face.nz, id);
                if (nid === id) continue;
                if (ff !== 0 && (nid === GLASS || nid === ICE)) continue;
                if (ff !== 0 && isOpaqueOccluder[nid]) continue;

                const fUdx = face.uAxis === 0 ? 1 : 0, fUdy = face.uAxis === 1 ? 1 : 0, fUdz = face.uAxis === 2 ? 1 : 0;
                const fVdx = face.vAxis === 0 ? 1 : 0, fVdy = face.vAxis === 1 ? 1 : 0, fVdz = face.vAxis === 2 ? 1 : 0;
                if (ff === 0 && isOpaqueOccluder[nid]) {
                  computeFaceCorners(lx, ly, lz, fUdx, fUdy, fUdz, fVdx, fVdy, fVdz, minBlk);
                } else {
                  computeFaceCorners(lx + face.nx, ly + face.ny, lz + face.nz, fUdx, fUdy, fUdz, fVdx, fVdy, fVdz, minBlk);
                }
                const tex = faceTexTable[id * 6 + ff];
                if (ff === 0) {
                  emitTransQuad8(
                    transVBuf, transIBuf, face,
                    wx, wy + h00, wz,
                    wx + 1, wy + h10, wz,
                    wx + 1, wy + h11, wz + 1,
                    wx, wy + h01, wz + 1,
                    0, 0, 1, 0, 1, 1, 0, 1,
                    tex, 1.0, cLight[0], cLight[1], cLight[2], cLight[3]
                  );
                } else if (ff === 1) {
                  emitTransQuad8(
                    transVBuf, transIBuf, face,
                    wx, wy, wz,
                    wx + 1, wy, wz,
                    wx + 1, wy, wz + 1,
                    wx, wy, wz + 1,
                    0, 0, 1, 0, 1, 1, 0, 1,
                    tex, 0.0, cLight[0], cLight[1], cLight[2], cLight[3]
                  );
                } else if (ff === 2) {
                  emitTransQuad8(
                    transVBuf, transIBuf, face,
                    wx + 1, wy, wz,
                    wx + 1, wy, wz + 1,
                    wx + 1, wy + h11, wz + 1,
                    wx + 1, wy + h10, wz,
                    1, h10, 0, h11, 0, 0, 1, 0,
                    tex, 0.0, cLight[0], cLight[1], cLight[2], cLight[3]
                  );
                } else if (ff === 3) {
                  emitTransQuad8(
                    transVBuf, transIBuf, face,
                    wx, wy, wz,
                    wx, wy, wz + 1,
                    wx, wy + h01, wz + 1,
                    wx, wy + h00, wz,
                    0, h00, 1, h01, 1, 0, 0, 0,
                    tex, 0.0, cLight[0], cLight[1], cLight[2], cLight[3]
                  );
                } else if (ff === 4) {
                  emitTransQuad8(
                    transVBuf, transIBuf, face,
                    wx, wy, wz + 1,
                    wx + 1, wy, wz + 1,
                    wx + 1, wy + h11, wz + 1,
                    wx, wy + h01, wz + 1,
                    0, h01, 1, h11, 1, 0, 0, 0,
                    tex, 0.0, cLight[0], cLight[1], cLight[2], cLight[3]
                  );
                } else {
                  emitTransQuad8(
                    transVBuf, transIBuf, face,
                    wx, wy, wz,
                    wx + 1, wy, wz,
                    wx + 1, wy + h10, wz,
                    wx, wy + h00, wz,
                    1, h00, 0, h10, 0, 0, 1, 0,
                    tex, 0.0, cLight[0], cLight[1], cLight[2], cLight[3]
                  );
                }
              }
            }
          }
        }
      }

      // Nether Portal: 4/16-thick translucent purple pane auto-aligned along Obsidian/Portal frame axis
      if (hasPortal) {
        const isFrameNeighbor = function (lx, ly, lz) {
          const nb = sampleBlock(lx, ly, lz, 0);
          return nb === PORTAL || nb === OBSIDIAN;
        };
        for (let ly = transMinY; ly <= transMaxY; ly++) {
          const yOff = ly << 8;
          for (let lz = 0; lz < CHUNK_Z; lz++) {
            const zOff = yOff | (lz << 4);
            for (let lx = 0; lx < CHUNK_X; lx++) {
              const id = blocks[zOff | lx];
              if (!isPortalBlock[id]) continue;

              const wx = wx0 + lx;
              const wy = ly;
              const wz = wz0 + lz;
              const tex = faceTexTable[id * 6 + 2];
              const pl = (sampleLight(lx, ly, lz) & 0xF0) | 15;

              const axisX = isFrameNeighbor(lx - 1, ly, lz) || isFrameNeighbor(lx + 1, ly, lz);
              const axisZ = isFrameNeighbor(lx, ly, lz - 1) || isFrameNeighbor(lx, ly, lz + 1);
              const spanZ = axisZ && !axisX;

              const px0 = spanZ ? (wx + 0.375) : wx;
              const px1 = spanZ ? (wx + 0.625) : (wx + 1.0);
              const pz0 = spanZ ? wz : (wz + 0.375);
              const pz1 = spanZ ? (wz + 1.0) : (wz + 0.625);

              for (let pf = 0; pf < 6; pf++) {
                const face = FACES[pf];
                const nid = sampleBlock(lx + face.nx, ly + face.ny, lz + face.nz, PORTAL);
                if (nid === PORTAL) continue;
                const isBroad = spanZ ? (pf === 2 || pf === 3) : (pf === 4 || pf === 5);
                if (!isBroad && isOpaqueOccluder[nid]) continue;
                const uMax = (pf <= 1) ? (spanZ ? 0.25 : 1.0) : (isBroad ? 1.0 : 0.25);
                const vBot = (pf <= 1) ? (spanZ ? 1.0 : 0.25) : 1.0;
                emitTransBoxFace8(
                  transVBuf, transIBuf, pf,
                  px0, wy, pz0, px1, wy + 1.0, pz1,
                  0.0, uMax, 0.0, vBot,
                  tex, 2.0, pl
                );
              }
            }
          }
        }
      }

      // End Portal: swirling cosmic starry plane at y = 0.75 (topFlag = 3.0)
      if (hasEndPortal) {
        for (let ly = transMinY; ly <= transMaxY; ly++) {
          const yOff = ly << 8;
          for (let lz = 0; lz < CHUNK_Z; lz++) {
            const zOff = yOff | (lz << 4);
            for (let lx = 0; lx < CHUNK_X; lx++) {
              const id = blocks[zOff | lx];
              if (!isEndPortalBlock[id]) continue;

              const wx = wx0 + lx;
              const wy = ly + 0.75;
              const wz = wz0 + lz;
              const tex = TEX_END_PORTAL;
              const pl = 255;

              emitTransQuad8(
                transVBuf, transIBuf, FACES[0],
                wx, wy, wz, wx + 1, wy, wz, wx + 1, wy, wz + 1, wx, wy, wz + 1,
                0, 0, 1, 0, 1, 1, 0, 1,
                tex, 3.0, pl, pl, pl, pl
              );
              emitTransQuad8(
                transVBuf, transIBuf, FACES[1],
                wx, wy - 0.01, wz, wx + 1, wy - 0.01, wz, wx + 1, wy - 0.01, wz + 1, wx, wy - 0.01, wz + 1,
                0, 0, 1, 0, 1, 1, 0, 1,
                tex, 3.0, pl, pl, pl, pl
              );
            }
          }
        }
      }
    }

    return {
      solidVerts: solidVBuf.data.slice(0, solidVBuf.len),
      solidIndices: solidIBuf.data.slice(0, solidIBuf.len),
      cutoutVerts: cutoutVBuf.data.slice(0, cutoutVBuf.len),
      cutoutIndices: cutoutIBuf.data.slice(0, cutoutIBuf.len),
      transVerts: transVBuf.data.slice(0, transVBuf.len),
      transIndices: transIBuf.data.slice(0, transIBuf.len),
      enchantTables: enchantTables,
      cx: cx,
      cz: cz,
    };
  }

  MC.Mesher = {
    AO_CURVE: AO_CURVE,
    SUBMERGED_BIT: SUBMERGED_BIT,
    smoothLighting: true,
    packTintRGB555: packTintRGB555,
    buildChunkMesh: buildChunkMesh,
  };
})(window.MC = window.MC || {});
