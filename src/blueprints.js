(function (MC) {
  'use strict';

  var SCHEMA_VERSION = 1;
  var MAX_DIM = 32;
  var MAX_BLOCKS = MAX_DIM * MAX_DIM * MAX_DIM;
  var MAX_PALETTE = 256;
  var MAX_JSON_BYTES = 512 * 1024;
  var MAX_SAVED_BLUEPRINTS = 50;
  var STORAGE_KEY = 'openvoxel_blueprints_v1';

  // Facing rotation (meta & 3): 0=+Z(South), 1=-Z(North), 2=-X(West), 3=+X(East)
  // 90 deg clockwise around +Y: South(0)->West(2)->North(1)->East(3)->South(0)
  var FACING_CW = [2, 3, 1, 0];

  // Wall torch mount (meta & 7): 0=floor, 1=-Z, 2=+Z, 3=-X, 4=+X
  // 90 deg clockwise around +Y: -Z(1)->+X(4)->+Z(2)->-X(3)->-Z(1)
  var TORCH_MOUNT_CW = [0, 4, 3, 1, 2];

  var FACING_4_NAMES = {
    OAK_STAIRS: true,
    COBBLE_STAIRS: true,
    CHEST: true,
    ENDER_CHEST: true,
    FURNACE: true,
    FURNACE_LIT: true,
    OAK_DOOR_CLOSED: true,
    OAK_DOOR_OPEN: true,
    BED: true,
    ANVIL: true,
    WITHER_SKULL_BLOCK: true,
    REPEATER: true,
    OAK_TRAPDOOR: true,
    OAK_SIGN: true,
    LADDER: true
  };

  var FACING_6_NAMES = {
    PISTON: true,
    STICKY_PISTON: true,
    PISTON_HEAD: true
  };

  var TORCH_NAMES = {
    TORCH: true,
    REDSTONE_TORCH: true
  };

  function getBlocksMap() {
    return MC.BLOCKS || MC.B || {};
  }

  function buildReverseBlockMap(B) {
    var rev = {};
    var keys = Object.keys(B);
    for (var i = 0; i < keys.length; i++) {
      var name = keys[i];
      var id = B[name];
      if (typeof id === 'number' && rev[id] === undefined) {
        rev[id] = name;
      }
    }
    return rev;
  }

  function resolveBlockId(name, B) {
    var map = B || getBlocksMap();
    if (typeof name !== 'string' || !name) return null;
    if (typeof map[name] === 'number') return map[name];
    var upper = name.toUpperCase();
    if (typeof map[upper] === 'number') return map[upper];
    return null;
  }

  function normalizeRotationSteps(rotation) {
    if (typeof rotation !== 'number' || !isFinite(rotation) || rotation === 0) return 0;
    var steps;
    if (Math.abs(rotation) >= 90 && rotation % 90 === 0) {
      steps = Math.round(rotation / 90);
    } else {
      steps = Math.round(rotation);
    }
    return ((steps % 4) + 4) % 4;
  }

  function rotateBlockMeta(blockName, meta, steps) {
    var m = (meta | 0) & 255;
    if (steps === 0 || !blockName) return m;
    var upper = String(blockName).toUpperCase();

    if (TORCH_NAMES[upper]) {
      var mount = m & 7;
      if (mount >= 1 && mount <= 4) {
        var nextMount = mount;
        for (var t = 0; t < steps; t++) nextMount = TORCH_MOUNT_CW[nextMount];
        return (m & ~7) | nextMount;
      }
      return m;
    }

    if (FACING_6_NAMES[upper]) {
      var f6 = m & 7;
      if (f6 < 4) {
        var nextF6 = f6;
        for (var p = 0; p < steps; p++) nextF6 = FACING_CW[nextF6];
        return (m & ~7) | nextF6;
      }
      return m;
    }

    if (FACING_4_NAMES[upper]) {
      if (upper === 'LADDER' && m === 0) return 0;
      var f4 = m & 3;
      var nextF4 = f4;
      for (var s = 0; s < steps; s++) nextF4 = FACING_CW[nextF4];
      return (m & ~3) | nextF4;
    }

    return m;
  }

  function slugifyId(name) {
    var base = String(name || 'blueprint')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40);
    return base || 'blueprint';
  }

  function validateAndNormalize(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error('Blueprint must be a JSON object');
    }
    if (raw.version !== SCHEMA_VERSION) {
      throw new Error('Unsupported blueprint version: ' + String(raw.version));
    }
    if (typeof raw.name !== 'string' || !raw.name.trim()) {
      throw new Error('Blueprint name must be a non-empty string');
    }
    var name = raw.name.trim().slice(0, 64);
    var author = (typeof raw.author === 'string' && raw.author.trim())
      ? raw.author.trim().slice(0, 48)
      : 'Unknown';

    if (!Array.isArray(raw.size) || raw.size.length !== 3) {
      throw new Error('Blueprint size must be a [w, h, d] triple');
    }
    var w = raw.size[0];
    var h = raw.size[1];
    var d = raw.size[2];
    if (
      !Number.isInteger(w) || !Number.isInteger(h) || !Number.isInteger(d) ||
      w < 1 || h < 1 || d < 1 || w > MAX_DIM || h > MAX_DIM || d > MAX_DIM
    ) {
      throw new Error('Blueprint size dimensions must be integers in 1..' + MAX_DIM);
    }

    if (!Array.isArray(raw.palette) || raw.palette.length > MAX_PALETTE) {
      throw new Error('Blueprint palette must be an array of at most ' + MAX_PALETTE + ' block names');
    }
    var palette = [];
    for (var pi = 0; pi < raw.palette.length; pi++) {
      var entry = raw.palette[pi];
      if (typeof entry !== 'string' || !entry.trim() || entry.length > 64) {
        throw new Error('Invalid palette entry at index ' + pi);
      }
      palette.push(entry.trim());
    }

    if (!Array.isArray(raw.blocks)) {
      throw new Error('Blueprint blocks must be an array');
    }
    var volume = w * h * d;
    if (raw.blocks.length > volume || raw.blocks.length > MAX_BLOCKS) {
      throw new Error('Blueprint block count exceeds volume limit');
    }

    var blocks = [];
    for (var bi = 0; bi < raw.blocks.length; bi++) {
      var b = raw.blocks[bi];
      if (!Array.isArray(b) || (b.length !== 4 && b.length !== 5)) {
        throw new Error('Invalid block tuple at index ' + bi);
      }
      var bx = b[0];
      var by = b[1];
      var bz = b[2];
      var pIdx = b[3];
      var meta = b.length === 5 ? b[4] : 0;

      if (!Number.isInteger(bx) || bx < 0 || bx >= w ||
          !Number.isInteger(by) || by < 0 || by >= h ||
          !Number.isInteger(bz) || bz < 0 || bz >= d) {
        throw new Error('Block coordinates out of bounds at index ' + bi);
      }
      if (!Number.isInteger(pIdx) || pIdx < 0 || pIdx >= palette.length) {
        throw new Error('Block palette index out of range at index ' + bi);
      }
      if (!Number.isInteger(meta) || meta < 0 || meta > 255) {
        throw new Error('Block meta out of range at index ' + bi);
      }

      if (meta !== 0) {
        blocks.push([bx, by, bz, pIdx, meta]);
      } else {
        blocks.push([bx, by, bz, pIdx]);
      }
    }

    var out = {
      version: SCHEMA_VERSION,
      name: name,
      author: author,
      size: [w, h, d],
      palette: palette,
      blocks: blocks
    };
    if (typeof raw.id === 'string' && raw.id.trim()) {
      out.id = raw.id.trim().slice(0, 64);
    }
    if (typeof raw.description === 'string' && raw.description.trim()) {
      out.description = raw.description.trim().slice(0, 160);
    }
    if (raw.builtin === true) {
      out.builtin = true;
    }
    return out;
  }

  function capture(world, x1, y1, z1, x2, y2, z2, name, author) {
    if (!world || typeof world.getBlock !== 'function') {
      throw new Error('capture requires a world with getBlock(x, y, z)');
    }
    var ix1 = Math.floor(x1);
    var iy1 = Math.floor(y1);
    var iz1 = Math.floor(z1);
    var ix2 = Math.floor(x2);
    var iy2 = Math.floor(y2);
    var iz2 = Math.floor(z2);

    var minX = Math.min(ix1, ix2);
    var maxX = Math.max(ix1, ix2);
    var minY = Math.min(iy1, iy2);
    var maxY = Math.max(iy1, iy2);
    var minZ = Math.min(iz1, iz2);
    var maxZ = Math.max(iz1, iz2);

    var w = maxX - minX + 1;
    var h = maxY - minY + 1;
    var d = maxZ - minZ + 1;

    if (w > MAX_DIM || h > MAX_DIM || d > MAX_DIM) {
      throw new RangeError('Capture region ' + w + 'x' + h + 'x' + d + ' exceeds max ' + MAX_DIM + 'x' + MAX_DIM + 'x' + MAX_DIM);
    }

    var B = getBlocksMap();
    var airId = B.AIR !== undefined ? B.AIR : 0;
    var rev = buildReverseBlockMap(B);
    var hasMeta = typeof world.getMeta === 'function';

    var palette = [];
    var paletteIndex = {};
    var blocks = [];

    for (var y = minY; y <= maxY; y++) {
      for (var z = minZ; z <= maxZ; z++) {
        for (var x = minX; x <= maxX; x++) {
          var id = world.getBlock(x, y, z);
          if (id === airId || id === 0 || id === undefined || id === null) continue;
          var blockName = rev[id];
          if (!blockName) continue;

          var pIdx = paletteIndex[blockName];
          if (pIdx === undefined) {
            pIdx = palette.length;
            palette.push(blockName);
            paletteIndex[blockName] = pIdx;
          }

          var meta = hasMeta ? ((world.getMeta(x, y, z) | 0) & 255) : 0;
          var rx = x - minX;
          var ry = y - minY;
          var rz = z - minZ;
          if (meta !== 0) {
            blocks.push([rx, ry, rz, pIdx, meta]);
          } else {
            blocks.push([rx, ry, rz, pIdx]);
          }
        }
      }
    }

    var cleanName = (typeof name === 'string' && name.trim()) ? name.trim().slice(0, 64) : 'Captured Structure';
    var cleanAuthor = (typeof author === 'string' && author.trim()) ? author.trim().slice(0, 48) : 'Player';

    return {
      version: SCHEMA_VERSION,
      id: slugifyId(cleanName),
      name: cleanName,
      author: cleanAuthor,
      size: [w, h, d],
      palette: palette,
      blocks: blocks
    };
  }

  function rotate(blueprint, steps) {
    var bp = validateAndNormalize(blueprint);
    var normSteps = normalizeRotationSteps(steps);
    var w = bp.size[0];
    var h = bp.size[1];
    var d = bp.size[2];
    var nw = (normSteps & 1) === 1 ? d : w;
    var nd = (normSteps & 1) === 1 ? w : d;
    var B = getBlocksMap();

    var rotBlocks = [];
    var previewBlocks = [];

    for (var i = 0; i < bp.blocks.length; i++) {
      var t = bp.blocks[i];
      var x = t[0];
      var y = t[1];
      var z = t[2];
      var pIdx = t[3];
      var meta = t.length >= 5 ? t[4] : 0;
      var blockName = bp.palette[pIdx];

      var nx, nz;
      if (normSteps === 0) {
        nx = x;
        nz = z;
      } else if (normSteps === 1) {
        nx = d - 1 - z;
        nz = x;
      } else if (normSteps === 2) {
        nx = w - 1 - x;
        nz = d - 1 - z;
      } else {
        nx = z;
        nz = w - 1 - x;
      }

      var rotMeta = rotateBlockMeta(blockName, meta, normSteps);
      if (rotMeta !== 0) {
        rotBlocks.push([nx, y, nz, pIdx, rotMeta]);
      } else {
        rotBlocks.push([nx, y, nz, pIdx]);
      }

      var resolvedId = resolveBlockId(blockName, B);
      previewBlocks.push({
        x: nx,
        y: y,
        z: nz,
        blockName: blockName,
        blockId: resolvedId,
        meta: rotMeta
      });
    }

    var out = {
      version: SCHEMA_VERSION,
      name: bp.name,
      author: bp.author,
      size: [nw, h, nd],
      palette: bp.palette.slice(),
      blocks: rotBlocks,
      rotation: normSteps * 90,
      steps: normSteps,
      previewBlocks: previewBlocks
    };
    if (bp.id) out.id = bp.id;
    if (bp.description) out.description = bp.description;
    return out;
  }

  function paste(world, blueprint, ox, oy, oz, rotation) {
    if (!world || typeof world.setBlock !== 'function' || typeof world.getBlock !== 'function') {
      throw new Error('paste requires a world with getBlock and setBlock');
    }
    var rotated = rotate(blueprint, rotation || 0);
    var baseX = Math.floor(ox);
    var baseY = Math.floor(oy);
    var baseZ = Math.floor(oz);
    var maxWorldY = (MC.CONST && typeof MC.CONST.CHUNK_Y === 'number') ? MC.CONST.CHUNK_Y : 128;
    var hasMeta = typeof world.getMeta === 'function';
    var hasEnsure = typeof world._ensureChunkGenerated === 'function';
    var hasGetChunkAt = typeof world.getChunkAt === 'function';

    var placedCount = 0;
    var skippedCount = 0;
    var entries = [];
    var pBlocks = rotated.previewBlocks;

    for (var i = 0; i < pBlocks.length; i++) {
      var pb = pBlocks[i];
      var wx = baseX + pb.x;
      var wy = baseY + pb.y;
      var wz = baseZ + pb.z;

      if (wy < 0 || wy >= maxWorldY || pb.blockId === null || pb.blockId === undefined) {
        skippedCount++;
        continue;
      }

      if (hasEnsure && hasGetChunkAt && !world.getChunkAt(wx, wz)) {
        world._ensureChunkGenerated(wx >> 4, wz >> 4);
      }

      var prevId = world.getBlock(wx, wy, wz);
      var prevMeta = hasMeta ? ((world.getMeta(wx, wy, wz) | 0) & 255) : 0;
      entries.push([wx, wy, wz, prevId, prevMeta]);

      world.setBlock(wx, wy, wz, pb.blockId, pb.meta, { recordMod: true, ensureChunk: true });
      placedCount++;
    }

    var nw = rotated.size[0];
    var nh = rotated.size[1];
    var nd = rotated.size[2];

    return {
      placedCount: placedCount,
      skippedCount: skippedCount,
      bounds: {
        minX: baseX,
        minY: baseY,
        minZ: baseZ,
        maxX: baseX + nw - 1,
        maxY: baseY + nh - 1,
        maxZ: baseZ + nd - 1,
        size: [nw, nh, nd]
      },
      undoSnapshot: {
        version: SCHEMA_VERSION,
        name: rotated.name,
        origin: [baseX, baseY, baseZ],
        entries: entries
      }
    };
  }

  function undo(world, undoSnapshot) {
    if (!world || typeof world.setBlock !== 'function') {
      throw new Error('undo requires a world with setBlock');
    }
    if (!undoSnapshot || !Array.isArray(undoSnapshot.entries)) {
      return { restoredCount: 0 };
    }
    var entries = undoSnapshot.entries;
    var restoredCount = 0;
    for (var i = entries.length - 1; i >= 0; i--) {
      var e = entries[i];
      if (!Array.isArray(e) || e.length < 4) continue;
      world.setBlock(e[0], e[1], e[2], e[3], e[4] || 0, { recordMod: true, ensureChunk: true });
      restoredCount++;
    }
    return { restoredCount: restoredCount };
  }

  function serialize(blueprint) {
    var clean = validateAndNormalize(blueprint);
    var payload = {
      version: clean.version,
      name: clean.name,
      author: clean.author,
      size: clean.size,
      palette: clean.palette,
      blocks: clean.blocks
    };
    if (clean.id) payload.id = clean.id;
    if (clean.description) payload.description = clean.description;
    return JSON.stringify(payload);
  }

  function deserialize(jsonString) {
    if (typeof jsonString !== 'string' || !jsonString.trim()) {
      throw new Error('Blueprint JSON must be a non-empty string');
    }
    if (jsonString.length > MAX_JSON_BYTES) {
      throw new Error('Blueprint JSON exceeds maximum size of ' + MAX_JSON_BYTES + ' bytes');
    }
    var parsed;
    try {
      parsed = JSON.parse(jsonString);
    } catch (err) {
      throw new Error('Malformed blueprint JSON: ' + (err && err.message ? err.message : String(err)));
    }
    return validateAndNormalize(parsed);
  }

  // -------------------------------------------------------------------------
  // Builder helper for authoring compact, readable Built-in Starter Blueprints
  // -------------------------------------------------------------------------
  function createBuilder(id, name, description, w, h, d) {
    var grid = {};
    var palette = [];
    var pMap = {};

    function idxOf(blockName) {
      var idx = pMap[blockName];
      if (idx === undefined) {
        idx = palette.length;
        palette.push(blockName);
        pMap[blockName] = idx;
      }
      return idx;
    }

    function set(x, y, z, blockName, meta) {
      if (x < 0 || x >= w || y < 0 || y >= h || z < 0 || z >= d) return;
      var key = x + ',' + y + ',' + z;
      if (!blockName || blockName === 'AIR') {
        delete grid[key];
        return;
      }
      var pIdx = idxOf(blockName);
      var m = (meta | 0) & 255;
      grid[key] = m !== 0 ? [x, y, z, pIdx, m] : [x, y, z, pIdx];
    }

    function fill(x1, y1, z1, x2, y2, z2, blockName, meta) {
      for (var y = y1; y <= y2; y++) {
        for (var z = z1; z <= z2; z++) {
          for (var x = x1; x <= x2; x++) {
            set(x, y, z, blockName, meta);
          }
        }
      }
    }

    function clear(x1, y1, z1, x2, y2, z2) {
      fill(x1, y1, z1, x2, y2, z2, 'AIR', 0);
    }

    function build() {
      var keys = Object.keys(grid);
      var blocks = [];
      for (var i = 0; i < keys.length; i++) {
        blocks.push(grid[keys[i]]);
      }
      blocks.sort(function (a, b) {
        return (a[1] - b[1]) || (a[2] - b[2]) || (a[0] - b[0]);
      });
      return {
        version: SCHEMA_VERSION,
        id: id,
        name: name,
        author: 'OpenVoxel',
        description: description,
        builtin: true,
        size: [w, h, d],
        palette: palette,
        blocks: blocks
      };
    }

    return { set: set, fill: fill, clear: clear, build: build };
  }

  // -------------------------------------------------------------------------
  // 5 Built-in Starter Blueprints
  // -------------------------------------------------------------------------
  function buildCozyOakCottage() {
    var b = createBuilder(
      'cozy_oak_cottage',
      'Cozy Oak Cottage',
      '7x6x7 furnished wooden house with cobblestone foundation, pitched roof, windows, door, bed, crafting table, furnace, and torches.',
      7, 6, 7
    );

    // y=0: Cobblestone foundation & oak planks interior floor
    b.fill(0, 0, 0, 6, 0, 6, 'COBBLESTONE');
    b.fill(1, 0, 1, 5, 0, 5, 'OAK_PLANKS');

    // y=1..3: Walls and corner oak log pillars
    b.fill(0, 1, 0, 6, 3, 6, 'OAK_PLANKS');
    b.clear(1, 1, 1, 5, 3, 5);
    b.fill(0, 1, 0, 0, 3, 0, 'OAK_LOG');
    b.fill(6, 1, 0, 6, 3, 0, 'OAK_LOG');
    b.fill(0, 1, 6, 0, 3, 6, 'OAK_LOG');
    b.fill(6, 1, 6, 6, 3, 6, 'OAK_LOG');

    // Front doorway at z=6, x=3 (2-block oak door facing -Z / inward)
    b.set(3, 1, 6, 'OAK_DOOR_CLOSED', 1);
    b.set(3, 2, 6, 'OAK_DOOR_CLOSED', 5);

    // Windows (GLASS_PANE at y=2)
    b.fill(0, 2, 2, 0, 2, 4, 'GLASS_PANE');
    b.fill(6, 2, 2, 6, 2, 4, 'GLASS_PANE');
    b.fill(2, 2, 0, 4, 2, 0, 'GLASS_PANE');
    b.set(1, 2, 6, 'GLASS_PANE');
    b.set(5, 2, 6, 'GLASS_PANE');

    // Interior furnishings
    b.set(1, 1, 1, 'BED', 0);
    b.set(5, 1, 1, 'CRAFTING_TABLE');
    b.set(5, 1, 2, 'FURNACE', 2);
    b.set(1, 1, 4, 'CHEST', 3);
    b.set(3, 1, 3, 'CARPET_RED');
    b.set(2, 1, 1, 'BOOKSHELF');

    // Wall torches for warm interior lighting
    b.set(3, 3, 1, 'TORCH', 1); // -Z wall
    b.set(1, 3, 3, 'TORCH', 3); // -X wall
    b.set(5, 3, 3, 'TORCH', 4); // +X wall

    // y=4..5: Pitched gabled roof
    b.fill(1, 4, 0, 5, 4, 0, 'OAK_PLANKS');
    b.fill(1, 4, 6, 5, 4, 6, 'OAK_PLANKS');
    b.fill(0, 4, 0, 0, 4, 6, 'OAK_STAIRS', 3); // ascends toward +X
    b.fill(6, 4, 0, 6, 4, 6, 'OAK_STAIRS', 2); // ascends toward -X
    b.fill(1, 4, 1, 1, 4, 5, 'OAK_PLANKS');
    b.fill(5, 4, 1, 5, 4, 5, 'OAK_PLANKS');

    b.fill(1, 5, 0, 1, 5, 6, 'OAK_STAIRS', 3);
    b.fill(5, 5, 0, 5, 5, 6, 'OAK_STAIRS', 2);
    b.fill(2, 5, 0, 4, 5, 6, 'OAK_SLAB');

    return b.build();
  }

  function buildStoneWatchtower() {
    var b = createBuilder(
      'stone_watchtower',
      'Stone Watchtower',
      '5x12x5 medieval lookout tower with battlements, interior ladder shaft, lanterns, and lookout chest.',
      5, 12, 5
    );

    // y=0: Solid cobblestone foundation with stone brick corners
    b.fill(0, 0, 0, 4, 0, 4, 'COBBLESTONE');
    b.set(0, 0, 0, 'STONE_BRICKS');
    b.set(4, 0, 0, 'STONE_BRICKS');
    b.set(0, 0, 4, 'STONE_BRICKS');
    b.set(4, 0, 4, 'STONE_BRICKS');

    // y=1..8: Hollow stone tower shaft
    b.fill(0, 1, 0, 4, 8, 4, 'COBBLESTONE');
    b.clear(1, 1, 1, 3, 8, 3);
    b.fill(0, 1, 0, 0, 8, 0, 'STONE_BRICKS');
    b.fill(4, 1, 0, 4, 8, 0, 'STONE_BRICKS');
    b.fill(0, 1, 4, 0, 8, 4, 'STONE_BRICKS');
    b.fill(4, 1, 4, 4, 8, 4, 'STONE_BRICKS');

    // Entrance door at z=4, x=2
    b.set(2, 1, 4, 'OAK_DOOR_CLOSED', 1);
    b.set(2, 2, 4, 'OAK_DOOR_CLOSED', 5);

    // Arrow slits (IRON_BARS) at y=3 and y=6
    b.set(0, 3, 2, 'IRON_BARS');
    b.set(4, 3, 2, 'IRON_BARS');
    b.set(2, 3, 0, 'IRON_BARS');
    b.set(0, 6, 2, 'IRON_BARS');
    b.set(4, 6, 2, 'IRON_BARS');
    b.set(2, 6, 4, 'IRON_BARS');

    // Mid-level floor at y=4 & upper lookout deck at y=9
    b.fill(1, 4, 1, 3, 4, 3, 'OAK_PLANKS');
    b.set(2, 4, 1, 'AIR'); // ladder shaft opening

    b.fill(0, 9, 0, 4, 9, 4, 'STONE_BRICKS');
    b.fill(1, 9, 1, 3, 9, 3, 'OAK_PLANKS');
    b.set(2, 9, 1, 'AIR'); // ladder top exit

    // Continuous ladder shaft on north interior wall (z=1 against wall at z=0)
    b.fill(2, 1, 1, 2, 9, 1, 'LADDER', 0);

    // Interior lantern & supply chest
    b.set(1, 5, 3, 'LANTERN', 0);
    b.set(3, 5, 3, 'CHEST', 1);

    // y=10: Battlement crenels + rooftop chest
    b.set(0, 10, 0, 'STONE_BRICKS');
    b.set(2, 10, 0, 'STONE_BRICKS');
    b.set(4, 10, 0, 'STONE_BRICKS');
    b.set(0, 10, 2, 'STONE_BRICKS');
    b.set(4, 10, 2, 'STONE_BRICKS');
    b.set(0, 10, 4, 'STONE_BRICKS');
    b.set(2, 10, 4, 'STONE_BRICKS');
    b.set(4, 10, 4, 'STONE_BRICKS');
    b.set(3, 10, 3, 'CHEST', 1);

    // y=11: Corner beacon lanterns
    b.set(0, 11, 0, 'LANTERN', 0);
    b.set(4, 11, 0, 'LANTERN', 0);
    b.set(0, 11, 4, 'LANTERN', 0);
    b.set(4, 11, 4, 'LANTERN', 0);

    return b.build();
  }

  function buildTreehouseOutpost() {
    var b = createBuilder(
      'treehouse_outpost',
      'Treehouse Outpost',
      '7x9x7 elevated jungle and oak lookout platform with fence railings, ladder, chest, and leaf canopy.',
      7, 9, 7
    );

    // Trunk & root buttresses
    b.fill(3, 0, 3, 3, 7, 3, 'JUNGLE_LOG');
    b.set(2, 0, 3, 'JUNGLE_LOG');
    b.set(4, 0, 3, 'JUNGLE_LOG');
    b.set(3, 0, 2, 'JUNGLE_LOG');
    b.set(2, 1, 3, 'JUNGLE_LOG');
    b.set(4, 1, 3, 'JUNGLE_LOG');

    // Elevated 5x5 lookout platform at y=4
    b.fill(1, 4, 1, 5, 4, 5, 'JUNGLE_PLANKS');
    b.set(3, 4, 3, 'JUNGLE_LOG');
    b.set(3, 4, 4, 'AIR'); // ladder hatch opening

    // Ladder climbing south side of trunk up onto the platform
    b.fill(3, 0, 4, 3, 4, 4, 'LADDER', 0);

    // y=5: Perimeter oak fence railings & lookout furnishings
    for (var i = 1; i <= 5; i++) {
      b.set(i, 5, 1, 'OAK_FENCE');
      b.set(i, 5, 5, 'OAK_FENCE');
      b.set(1, 5, i, 'OAK_FENCE');
      b.set(5, 5, i, 'OAK_FENCE');
    }
    b.set(2, 5, 2, 'CRAFTING_TABLE');
    b.set(4, 5, 2, 'CHEST', 0);
    b.set(1, 6, 1, 'LANTERN', 0);
    b.set(5, 6, 1, 'LANTERN', 0);
    b.set(1, 6, 5, 'LANTERN', 0);
    b.set(5, 6, 5, 'LANTERN', 0);

    // y=6..8: Lush jungle & oak canopy overhead
    b.set(0, 6, 3, 'JUNGLE_LEAVES');
    b.set(6, 6, 3, 'JUNGLE_LEAVES');
    b.set(3, 6, 0, 'JUNGLE_LEAVES');
    b.set(3, 6, 6, 'JUNGLE_LEAVES');

    for (var z7 = 0; z7 <= 6; z7++) {
      for (var x7 = 0; x7 <= 6; x7++) {
        var cornerDist = Math.abs(x7 - 3) + Math.abs(z7 - 3);
        if (cornerDist > 5) continue;
        if (x7 === 3 && z7 === 3) continue;
        b.set(x7, 7, z7, ((x7 + z7) & 1) === 0 ? 'JUNGLE_LEAVES' : 'OAK_LEAVES');
      }
    }
    for (var z8 = 1; z8 <= 5; z8++) {
      for (var x8 = 1; x8 <= 5; x8++) {
        if (Math.abs(x8 - 3) === 2 && Math.abs(z8 - 3) === 2) continue;
        b.set(x8, 8, z8, ((x8 + z8) & 1) === 0 ? 'OAK_LEAVES' : 'JUNGLE_LEAVES');
      }
    }

    return b.build();
  }

  function buildNetherPortalShrine() {
    var b = createBuilder(
      'nether_portal_shrine',
      'Nether Portal Shrine',
      '7x7x5 stone-brick shrine framing an obsidian Nether Portal with glowing lanterns.',
      7, 7, 5
    );

    // y=0: Stone-brick dais with mossy cobble inlay and entry steps
    b.fill(0, 0, 0, 6, 0, 4, 'STONE_BRICKS');
    b.set(1, 0, 1, 'MOSSY_COBBLE');
    b.set(5, 0, 1, 'MOSSY_COBBLE');
    b.set(1, 0, 3, 'MOSSY_COBBLE');
    b.set(5, 0, 3, 'MOSSY_COBBLE');
    b.fill(2, 0, 4, 4, 0, 4, 'COBBLE_STAIRS', 1); // steps facing +Z ascending toward -Z
    b.fill(2, 0, 0, 4, 0, 0, 'COBBLE_STAIRS', 0);

    // y=1..5, z=2: Symmetrical 5x5 Obsidian frame with 3x3 active Portal interior
    b.fill(1, 1, 2, 5, 1, 2, 'OBSIDIAN');
    b.fill(1, 5, 2, 5, 5, 2, 'OBSIDIAN');
    b.fill(1, 1, 2, 1, 5, 2, 'OBSIDIAN');
    b.fill(5, 1, 2, 5, 5, 2, 'OBSIDIAN');
    b.fill(2, 2, 2, 4, 4, 2, 'PORTAL');

    // Four flanking stone-brick shrine pillars + lanterns
    var corners = [[0, 1], [6, 1], [0, 3], [6, 3]];
    for (var c = 0; c < corners.length; c++) {
      var cx = corners[c][0];
      var cz = corners[c][1];
      b.fill(cx, 1, cz, cx, 4, cz, 'STONE_BRICKS');
      b.set(cx, 5, cz, 'LANTERN', 0);
    }

    // y=6: Crown arch above portal
    b.fill(1, 6, 2, 5, 6, 2, 'COBBLE_SLAB');
    b.set(2, 6, 2, 'STONE_BRICKS');
    b.set(3, 6, 2, 'GOLD_BLOCK');
    b.set(4, 6, 2, 'STONE_BRICKS');

    return b.build();
  }

  function buildFarmWellPlaza() {
    var b = createBuilder(
      'farm_well_plaza',
      'Farm & Well Plaza',
      '9x5x9 irrigated farmland plaza with cobblestone well, perimeter fences, and corner lanterns.',
      9, 5, 9
    );

    // y=0: Solid sub-foundation so the plaza sits cleanly on uneven terrain
    b.fill(0, 0, 0, 8, 0, 8, 'DIRT');
    b.fill(3, 0, 3, 5, 0, 5, 'COBBLESTONE');

    // y=1: Cobblestone cross paths, perimeter curb, central well water, and 4 irrigated farmland plots
    b.fill(0, 1, 0, 8, 1, 8, 'COBBLESTONE');

    // Four 3x3 garden quadrants (x=1..3 -> wait, well is 3..5 so quadrants are 1..2 and 6..7 -> 2x2 each plus water at corner)
    // Better: make well 3x3 at x=3..5, z=3..5; farmland in 4 quadrants with corner irrigation water blocks!
    var plots = [
      [1, 1, 2, 2],
      [6, 1, 7, 2],
      [1, 6, 2, 7],
      [6, 6, 7, 7]
    ];
    for (var p = 0; p < plots.length; p++) {
      b.fill(plots[p][0], 1, plots[p][1], plots[p][2], 1, plots[p][3], 'FARMLAND');
      b.fill(plots[p][0], 2, plots[p][1], plots[p][2], 2, plots[p][3], 'WHEAT', 3);
    }
    // Additional irrigated farmland strips adjacent to central cross paths
    b.set(3, 1, 1, 'WATER');
    b.set(5, 1, 1, 'WATER');
    b.set(3, 1, 7, 'WATER');
    b.set(5, 1, 7, 'WATER');
    b.set(1, 1, 3, 'FARMLAND'); b.set(1, 2, 3, 'WHEAT', 3);
    b.set(2, 1, 3, 'FARMLAND'); b.set(2, 2, 3, 'WHEAT', 3);
    b.set(6, 1, 3, 'FARMLAND'); b.set(6, 2, 3, 'WHEAT', 3);
    b.set(7, 1, 3, 'FARMLAND'); b.set(7, 2, 3, 'WHEAT', 3);
    b.set(1, 1, 5, 'FARMLAND'); b.set(1, 2, 5, 'WHEAT', 3);
    b.set(2, 1, 5, 'FARMLAND'); b.set(2, 2, 5, 'WHEAT', 3);
    b.set(6, 1, 5, 'FARMLAND'); b.set(6, 2, 5, 'WHEAT', 3);
    b.set(7, 1, 5, 'FARMLAND'); b.set(7, 2, 5, 'WHEAT', 3);

    // Central cobblestone well at (3..5, 1..4, 3..5)
    b.set(4, 1, 4, 'WATER');
    b.set(3, 2, 3, 'COBBLESTONE');
    b.set(4, 2, 3, 'COBBLE_SLAB');
    b.set(5, 2, 3, 'COBBLESTONE');
    b.set(3, 2, 4, 'COBBLE_SLAB');
    b.set(5, 2, 4, 'COBBLE_SLAB');
    b.set(3, 2, 5, 'COBBLESTONE');
    b.set(4, 2, 5, 'COBBLE_SLAB');
    b.set(5, 2, 5, 'COBBLESTONE');

    // Well canopy posts, hanging lantern, and roof
    b.set(3, 3, 3, 'OAK_FENCE');
    b.set(5, 3, 3, 'OAK_FENCE');
    b.set(3, 3, 5, 'OAK_FENCE');
    b.set(5, 3, 5, 'OAK_FENCE');
    b.set(4, 3, 4, 'LANTERN', 1); // hanging lantern
    b.fill(3, 4, 3, 5, 4, 5, 'OAK_SLAB');
    b.set(4, 4, 4, 'OAK_PLANKS');

    // Perimeter oak fence with 4 centered walkway openings
    for (var i = 0; i <= 8; i++) {
      if (i !== 4) {
        b.set(i, 2, 0, 'OAK_FENCE');
        b.set(i, 2, 8, 'OAK_FENCE');
        b.set(0, 2, i, 'OAK_FENCE');
        b.set(8, 2, i, 'OAK_FENCE');
      }
    }

    // Corner lanterns atop perimeter fence posts
    b.set(0, 3, 0, 'LANTERN', 0);
    b.set(8, 3, 0, 'LANTERN', 0);
    b.set(0, 3, 8, 'LANTERN', 0);
    b.set(8, 3, 8, 'LANTERN', 0);

    return b.build();
  }

  var BUILTINS = [
    buildCozyOakCottage(),
    buildStoneWatchtower(),
    buildTreehouseOutpost(),
    buildNetherPortalShrine(),
    buildFarmWellPlaza()
  ];

  function cloneBlueprint(bp) {
    var blocksCopy = [];
    for (var i = 0; i < bp.blocks.length; i++) {
      blocksCopy.push(bp.blocks[i].slice());
    }
    var out = {
      version: bp.version,
      name: bp.name,
      author: bp.author,
      size: bp.size.slice(),
      palette: bp.palette.slice(),
      blocks: blocksCopy
    };
    if (bp.id) out.id = bp.id;
    if (bp.description) out.description = bp.description;
    if (bp.builtin) out.builtin = true;
    return out;
  }

  function getBuiltins() {
    var out = [];
    for (var i = 0; i < BUILTINS.length; i++) {
      out.push(cloneBlueprint(BUILTINS[i]));
    }
    return out;
  }

  // -------------------------------------------------------------------------
  // localStorage persistence for user-saved blueprints
  // -------------------------------------------------------------------------
  function getStorage() {
    try {
      if (typeof localStorage !== 'undefined' && localStorage && typeof localStorage.getItem === 'function') {
        return localStorage;
      }
    } catch (_) {}
    return null;
  }

  function listSaved() {
    var store = getStorage();
    if (!store) return [];
    try {
      var raw = store.getItem(STORAGE_KEY);
      if (!raw) return [];
      var arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return [];
      var valid = [];
      for (var i = 0; i < arr.length; i++) {
        try {
          valid.push(validateAndNormalize(arr[i]));
        } catch (_) {}
      }
      return valid;
    } catch (_) {
      return [];
    }
  }

  function writeSavedList(list) {
    var store = getStorage();
    if (!store) return false;
    try {
      store.setItem(STORAGE_KEY, JSON.stringify(list));
      return true;
    } catch (_) {
      return false;
    }
  }

  function saveUserBlueprint(blueprint) {
    var clean = validateAndNormalize(blueprint);
    if (!clean.id) {
      clean.id = slugifyId(clean.name);
    }
    delete clean.builtin;

    var list = listSaved();
    var replaced = false;
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === clean.id || list[i].name === clean.name) {
        list[i] = clean;
        replaced = true;
        break;
      }
    }
    if (!replaced) {
      list.unshift(clean);
      if (list.length > MAX_SAVED_BLUEPRINTS) {
        list.length = MAX_SAVED_BLUEPRINTS;
      }
    }
    writeSavedList(list);
    return cloneBlueprint(clean);
  }

  function deleteUserBlueprint(idOrName) {
    if (!idOrName) return false;
    var key = String(idOrName);
    var list = listSaved();
    var next = [];
    var removed = false;
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === key || list[i].name === key) {
        removed = true;
      } else {
        next.push(list[i]);
      }
    }
    if (removed) writeSavedList(next);
    return removed;
  }

  function getAll() {
    return getBuiltins().concat(listSaved());
  }

  function getById(idOrName) {
    if (!idOrName) return null;
    var needle = String(idOrName).trim().toLowerCase();
    var all = getAll();
    for (var i = 0; i < all.length; i++) {
      if ((all[i].id && all[i].id.toLowerCase() === needle) ||
          all[i].name.toLowerCase() === needle) {
        return cloneBlueprint(all[i]);
      }
    }
    return null;
  }

  MC.Blueprints = {
    SCHEMA_VERSION: SCHEMA_VERSION,
    MAX_DIM: MAX_DIM,
    STORAGE_KEY: STORAGE_KEY,
    capture: capture,
    paste: paste,
    undo: undo,
    serialize: serialize,
    deserialize: deserialize,
    rotate: rotate,
    getBuiltins: getBuiltins,
    listSaved: listSaved,
    saveUserBlueprint: saveUserBlueprint,
    deleteUserBlueprint: deleteUserBlueprint,
    getAll: getAll,
    getById: getById,
    validate: validateAndNormalize
  };
})(typeof window !== 'undefined' ? (window.MC = window.MC || {}) : (globalThis.MC = globalThis.MC || {}));
