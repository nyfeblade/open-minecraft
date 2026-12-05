(function (MC) {
  'use strict';

  var TWO_PI = Math.PI * 2;
  var HALF_PI = Math.PI * 0.5;
  var COL_EPS = 0.002;
  var SNAP_EPS = 0.003;

  var GRAVITY = 26.0;
  var TERMINAL_VEL = -36.0;
  var ARROW_GRAVITY = 20.0;
  var ARROW_AIR_DRAG = 0.6; // ~0.99 per 20Hz tick
  var ARROW_WATER_DRAG = 4.2;

  var MOB_INVULN_SEC = 0.50;    // 10 Java ticks
  var PLAYER_INVULN_SEC = 0.50; // 10 Java ticks
  var SURVIVAL_REACH = 3.0;
  var CREATIVE_REACH = 5.0;
  var HITBOX_PICK_PAD = 0.08;

  var CREEPER_IGNITE_DIST = 3.0;
  var CREEPER_CANCEL_DIST = 7.0;
  var CREEPER_FUSE_DURATION = 1.5;
  var CREEPER_BLAST_RADIUS = 3.0;
  var CREEPER_CHARGED_RADIUS = 6.0;

  var ENDERMAN_STARE_DOT = 0.9935; // ~6.5 deg gaze cone
  var ENDERMAN_STARE_MIN_SEC = 0.12;
  var ENDERMAN_STARE_RANGE = 64.0;

  var MAX_HEAD_DELTA = 1.309; // 75 deg max head-to-body offset
  var DEATH_DURATION_NORMAL = 1.0;
  var DEATH_DURATION_BOSS = 2.8;

  // =========================================================================
  // Canonical Hitboxes Matching src/models.js Geometry & Java Edition Bounds
  // =========================================================================

  var MOB_HITBOXES = {
    pig:              { hw: 0.45, h: 0.90, eyeHeight: 0.72, stride: 2.6 },
    cow:              { hw: 0.45, h: 1.40, eyeHeight: 1.25, stride: 2.3 },
    sheep:            { hw: 0.45, h: 1.30, eyeHeight: 1.15, stride: 2.4 },
    chicken:          { hw: 0.22, h: 0.70, eyeHeight: 0.60, stride: 3.6 },
    wolf:             { hw: 0.30, h: 0.85, eyeHeight: 0.68, stride: 2.9 },
    horse:            { hw: 0.65, h: 1.60, eyeHeight: 1.50, stride: 1.9 },
    rabbit:           { hw: 0.22, h: 0.50, eyeHeight: 0.38, stride: 3.8 },
    squid:            { hw: 0.40, h: 0.80, eyeHeight: 0.40, stride: 2.0 },
    villager:         { hw: 0.30, h: 1.95, eyeHeight: 1.62, stride: 2.4 },
    iron_golem:       { hw: 0.70, h: 2.70, eyeHeight: 2.35, stride: 1.7 },
    zombie:           { hw: 0.30, h: 1.95, eyeHeight: 1.74, stride: 2.4 },
    baby_zombie:      { hw: 0.22, h: 0.98, eyeHeight: 0.88, stride: 3.5 },
    chicken_jockey:   { hw: 0.30, h: 1.45, eyeHeight: 1.28, stride: 3.4 },
    skeleton:         { hw: 0.30, h: 1.95, eyeHeight: 1.74, stride: 2.4 },
    wither_skeleton:  { hw: 0.35, h: 2.40, eyeHeight: 2.10, stride: 2.1 },
    spider:           { hw: 0.70, h: 0.90, eyeHeight: 0.65, stride: 3.2 },
    creeper:          { hw: 0.30, h: 1.70, eyeHeight: 1.45, stride: 2.6 },
    enderman:         { hw: 0.30, h: 2.90, eyeHeight: 2.55, stride: 1.8 },
    slime:            { hw: 0.50, h: 1.00, eyeHeight: 0.60, stride: 2.0 },
    magma_cube:       { hw: 0.50, h: 1.00, eyeHeight: 0.60, stride: 2.0 },
    witch:            { hw: 0.30, h: 1.95, eyeHeight: 1.62, stride: 2.4 },
    ghast:            { hw: 2.00, h: 4.00, eyeHeight: 2.60, stride: 1.0 },
    zombified_piglin: { hw: 0.30, h: 1.95, eyeHeight: 1.74, stride: 2.4 },
    blaze:            { hw: 0.30, h: 1.80, eyeHeight: 1.45, stride: 2.0 },
    ender_dragon:     { hw: 2.80, h: 3.20, eyeHeight: 2.00, stride: 1.0 },
    wither:           { hw: 0.85, h: 3.50, eyeHeight: 2.80, stride: 1.0 },
    warden:           { hw: 0.45, h: 2.90, eyeHeight: 2.50, stride: 1.8 }
  };

  var UNBLOCKABLE_SOURCES = {
    void: true,
    starve: true,
    drown: true,
    fall: true,
    fire: true,
    lava: true,
    wither: true,
    magic: true,
    suffocation: true,
    sonic_boom: true
  };

  // =========================================================================
  // Math & Registry Helpers
  // =========================================================================

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function safeNum(v, fallback) {
    return (typeof v === 'number' && isFinite(v)) ? v : fallback;
  }

  function wrapAngle(a) {
    while (a > Math.PI) a -= TWO_PI;
    while (a < -Math.PI) a += TWO_PI;
    return a;
  }

  function stepAngle(current, target, maxDelta) {
    var diff = wrapAngle(target - current);
    if (Math.abs(diff) <= maxDelta) return wrapAngle(target);
    return wrapAngle(current + (diff > 0 ? maxDelta : -maxDelta));
  }

  function randInt(lo, hi, rng) {
    var r = typeof rng === 'function' ? rng() : Math.random();
    return lo + Math.floor(r * (hi - lo + 1));
  }

  function getBlocks() {
    return MC.BLOCKS || {
      AIR: 0, GRASS: 1, DIRT: 2, STONE: 3, COBBLESTONE: 4, SAND: 6, BEDROCK: 11, WATER: 12, LAVA: 13,
      OAK_LEAVES: 16, BIRCH_LEAVES: 19, SPRUCE_LEAVES: 22,
      TORCH: 32, GLASS: 33, CACTUS: 36, TALL_GRASS: 37, POPPY: 38, DANDELION: 39,
      WOOL: 42, OAK_DOOR_CLOSED: 47, OAK_DOOR_OPEN: 48, OAK_FENCE: 49, OAK_SLAB: 50, COBBLE_SLAB: 51,
      BED: 52, FIRE: 54, OAK_STAIRS: 55, COBBLE_STAIRS: 56,
      RAIL: 82, POWERED_RAIL: 83, CAMPFIRE: 92, OAK_TRAPDOOR: 93, GLASS_PANE: 95, LILY_PAD: 97,
      SOUL_FIRE: 99, SCULK_CATALYST: 189, JUNGLE_LEAVES: 192, ACACIA_LEAVES: 196, CHERRY_LEAVES: 201,
      NETHER_BRICK_FENCE: 230, SCULK: 253
    };
  }

  function getItems() {
    return MC.ITEMS || {
      COAL: 101, IRON_INGOT: 102, GOLD_INGOT: 103, REDSTONE: 104,
      RAW_PORK: 130, COOKED_PORK: 131, RAW_BEEF: 132, COOKED_BEEF: 133,
      BOW: 136, ARROW: 137, LEATHER: 154, BONE: 155,
      RAW_CHICKEN: 156, COOKED_CHICKEN: 157, FEATHER: 158,
      RAW_MUTTON: 159, COOKED_MUTTON: 160, RAW_RABBIT: 161, COOKED_RABBIT: 162,
      ROTTEN_FLESH: 163, STRING: 165, GUNPOWDER: 166, ENDER_PEARL: 167,
      SLIMEBALL: 168, BLAZE_ROD: 169, GHAST_TEAR: 172, MAGMA_CREAM: 173,
      INK_SAC: 174, WHEAT_SEEDS: 177, WHEAT_ITEM: 178, CARROT: 180,
      GOLD_SWORD: 182, SHIELD: 187,
      WITHER_SKELETON_SKULL: 301, GOLDEN_CARROT: 305, SPIDER_EYE: 306,
      NETHER_STAR: 320, ECHO_SHARD: 350,
      DISC_CAT: 342, DISC_BLOCKS: 343, DISC_CHIRP: 344,
      DISC_MALL: 345, DISC_PIGSTEP: 346, DISC_MELLOHI: 347
    };
  }

  function getMobHitbox(mobOrType, opts) {
    var type = typeof mobOrType === 'string'
      ? mobOrType.toLowerCase()
      : String((mobOrType && mobOrType.type) || 'pig').toLowerCase();
    var base = MOB_HITBOXES[type] || MOB_HITBOXES.pig;
    var o = (typeof mobOrType === 'object' && mobOrType) ? mobOrType : (opts || {});
    var hw = base.hw;
    var h = base.h;
    var eyeHeight = base.eyeHeight;

    if (type === 'slime' || type === 'magma_cube') {
      var sz = clamp(typeof o.size === 'number' ? Math.round(o.size) : 2, 1, 3);
      if (sz === 3) { hw = 0.95; h = 1.90; eyeHeight = 1.15; }
      else if (sz === 2) { hw = 0.50; h = 1.00; eyeHeight = 0.60; }
      else { hw = 0.26; h = 0.52; eyeHeight = 0.30; }
    } else if (o.isBaby && type !== 'baby_zombie' && type !== 'chicken_jockey') {
      hw *= 0.6;
      h *= 0.6;
      eyeHeight *= 0.6;
    }

    return { hw: hw, h: h, eyeHeight: eyeHeight, stride: base.stride };
  }

  // =========================================================================
  // 1. Voxel Collision, Hazard, Line-of-Sight & Suffocation Safety
  // =========================================================================

  function isLeafBlockId(id) {
    var B = getBlocks();
    return id === B.OAK_LEAVES || id === B.BIRCH_LEAVES || id === B.SPRUCE_LEAVES ||
      id === B.JUNGLE_LEAVES || id === B.ACACIA_LEAVES || id === B.CHERRY_LEAVES;
  }

  function isHazardBlockId(id) {
    var B = getBlocks();
    return id === B.LAVA || id === B.FIRE || id === B.SOUL_FIRE || id === B.CACTUS || id === B.CAMPFIRE;
  }

  function isFenceBlockId(id) {
    var B = getBlocks();
    return id === B.OAK_FENCE || id === B.NETHER_BRICK_FENCE;
  }

  function getBlockId(world, bx, by, bz) {
    if (!world || typeof world.getBlock !== 'function') return 0;
    return world.getBlock(bx | 0, by | 0, bz | 0) || 0;
  }

  function isWaterAt(world, x, y, z) {
    if (!world) return false;
    var bx = Math.floor(x), by = Math.floor(y), bz = Math.floor(z);
    if (typeof world.isWater === 'function') return !!world.isWater(bx, by, bz);
    return getBlockId(world, bx, by, bz) === getBlocks().WATER;
  }

  function isLavaAt(world, x, y, z) {
    if (!world) return false;
    var bx = Math.floor(x), by = Math.floor(y), bz = Math.floor(z);
    if (typeof world.isLava === 'function') return !!world.isLava(bx, by, bz);
    return getBlockId(world, bx, by, bz) === getBlocks().LAVA;
  }

  function getBlockCollisionHeight(world, bx, by, bz) {
    if (!world) return 0;
    var id = getBlockId(world, bx, by, bz);
    if (!id) return 0;
    var B = getBlocks();
    if (id === B.WATER || id === B.LAVA || id === B.FIRE || id === B.SOUL_FIRE ||
        id === B.TALL_GRASS || id === B.POPPY || id === B.DANDELION || id === B.TORCH ||
        id === B.OAK_DOOR_OPEN || id === B.RAIL || id === B.POWERED_RAIL) {
      return 0;
    }
    if (isFenceBlockId(id)) return 1.5;
    if (id === B.OAK_SLAB || id === B.COBBLE_SLAB || id === B.BED) return 0.5;
    if (id === B.LILY_PAD) return 0.08;
    if (typeof world.isSolid === 'function') {
      return world.isSolid(bx | 0, by | 0, bz | 0) ? 1.0 : 0;
    }
    if (MC.Registry && typeof MC.Registry.getBlockInfo === 'function') {
      var info = MC.Registry.getBlockInfo(id);
      return (info && info.solid) ? 1.0 : 0;
    }
    return 1.0;
  }

  function isOpaqueForLOS(world, bx, by, bz) {
    var id = getBlockId(world, bx, by, bz);
    if (!id) return false;
    var B = getBlocks();
    if (id === B.GLASS || id === B.GLASS_PANE || id === B.OAK_DOOR_OPEN ||
        id === B.WATER || id === B.LAVA || id === B.FIRE || id === B.SOUL_FIRE ||
        id === B.TORCH || id === B.TALL_GRASS || id === B.POPPY || id === B.DANDELION ||
        id === B.RAIL || id === B.POWERED_RAIL || id === B.LILY_PAD || isFenceBlockId(id)) {
      return false;
    }
    if (MC.Registry && typeof MC.Registry.getBlockInfo === 'function') {
      var info = MC.Registry.getBlockInfo(id);
      if (info) return !!(info.solid && info.opaque !== false);
    }
    return getBlockCollisionHeight(world, bx, by, bz) > 0;
  }

  function isSolidForRay(world, bx, by, bz) {
    return getBlockCollisionHeight(world, bx, by, bz) > 0;
  }

  function isAABBFree(world, x, y, z, hw, h) {
    if (!world) return true;
    var minX = Math.floor(x - hw + COL_EPS);
    var maxX = Math.floor(x + hw - COL_EPS);
    var minY = Math.floor(y - 0.55 + COL_EPS);
    var maxY = Math.floor(y + h - COL_EPS);
    var minZ = Math.floor(z - hw + COL_EPS);
    var maxZ = Math.floor(z + hw - COL_EPS);
    for (var by = minY; by <= maxY; by++) {
      for (var bz = minZ; bz <= maxZ; bz++) {
        for (var bx = minX; bx <= maxX; bx++) {
          var bh = getBlockCollisionHeight(world, bx, by, bz);
          if (bh > 0 && by < y + h - COL_EPS && (by + bh) > y + COL_EPS) {
            return false;
          }
        }
      }
    }
    return true;
  }

  function hasHazardInAABB(world, x, y, z, hw, h, rejectWater) {
    if (!world) return false;
    var minX = Math.floor(x - hw);
    var maxX = Math.floor(x + hw);
    var minY = Math.floor(y);
    var maxY = Math.floor(y + h - COL_EPS);
    var minZ = Math.floor(z - hw);
    var maxZ = Math.floor(z + hw);
    var B = getBlocks();
    for (var by = minY; by <= maxY; by++) {
      for (var bz = minZ; bz <= maxZ; bz++) {
        for (var bx = minX; bx <= maxX; bx++) {
          var id = getBlockId(world, bx, by, bz);
          if (isHazardBlockId(id)) return true;
          if (rejectWater && id === B.WATER) return true;
        }
      }
    }
    return false;
  }

  function hasHazardUnderFootprint(world, x, y, z, hw, rejectWater) {
    if (!world) return false;
    var by = Math.floor(y - 0.05);
    var minX = Math.floor(x - hw + COL_EPS);
    var maxX = Math.floor(x + hw - COL_EPS);
    var minZ = Math.floor(z - hw + COL_EPS);
    var maxZ = Math.floor(z + hw - COL_EPS);
    var B = getBlocks();
    for (var bz = minZ; bz <= maxZ; bz++) {
      for (var bx = minX; bx <= maxX; bx++) {
        var id = getBlockId(world, bx, by, bz);
        if (isHazardBlockId(id)) return true;
        if (rejectWater && id === B.WATER) return true;
      }
    }
    return false;
  }

  function hasGroundSupport(world, x, y, z, hw) {
    if (!world) return false;
    var minX = Math.floor(x - hw + COL_EPS);
    var maxX = Math.floor(x + hw - COL_EPS);
    var minZ = Math.floor(z - hw + COL_EPS);
    var maxZ = Math.floor(z + hw - COL_EPS);
    var yMin = Math.floor(y - 1.55);
    var yMax = Math.floor(y + 0.05);
    for (var by = yMin; by <= yMax; by++) {
      for (var bz = minZ; bz <= maxZ; bz++) {
        for (var bx = minX; bx <= maxX; bx++) {
          var bh = getBlockCollisionHeight(world, bx, by, bz);
          if (bh > 0) {
            var top = by + bh;
            if (top >= y - 0.06 && top <= y + 0.06) return true;
          }
        }
      }
    }
    return false;
  }

  function isStandingOnLeaves(world, x, y, z, hw) {
    if (!world) return false;
    var by = Math.floor(y - 0.05);
    var minX = Math.floor(x - hw + COL_EPS);
    var maxX = Math.floor(x + hw - COL_EPS);
    var minZ = Math.floor(z - hw + COL_EPS);
    var maxZ = Math.floor(z + hw - COL_EPS);
    for (var bz = minZ; bz <= maxZ; bz++) {
      for (var bx = minX; bx <= maxX; bx++) {
        if (isLeafBlockId(getBlockId(world, bx, by, bz))) return true;
      }
    }
    return false;
  }

  function getDropDepth(world, x, y, z, maxCheck) {
    if (!world) return 0;
    var limit = typeof maxCheck === 'number' ? maxCheck : 5;
    var bx = Math.floor(x);
    var bz = Math.floor(z);
    var startBy = Math.floor(y - 0.05);
    for (var d = 0; d <= limit; d++) {
      var by = startBy - d;
      if (by < 1) return limit + 1;
      if (isWaterAt(world, bx, by, bz)) return 0;
      if (getBlockCollisionHeight(world, bx, by, bz) > 0) return d;
    }
    return limit + 1;
  }

  // Amanatides-Woo 3D DDA voxel traversal for Line-of-Sight & ray occlusion
  function traceVoxels(world, ox, oy, oz, dx, dy, dz, maxDist, blockPredicate) {
    if (!world || maxDist <= 0) return null;
    var len = Math.hypot(dx, dy, dz);
    if (len < 1e-8) return null;
    dx /= len; dy /= len; dz /= len;

    var bx = Math.floor(ox);
    var by = Math.floor(oy);
    var bz = Math.floor(oz);

    var stepX = dx > 0 ? 1 : (dx < 0 ? -1 : 0);
    var stepY = dy > 0 ? 1 : (dy < 0 ? -1 : 0);
    var stepZ = dz > 0 ? 1 : (dz < 0 ? -1 : 0);

    var tDeltaX = stepX !== 0 ? Math.abs(1.0 / dx) : Infinity;
    var tDeltaY = stepY !== 0 ? Math.abs(1.0 / dy) : Infinity;
    var tDeltaZ = stepZ !== 0 ? Math.abs(1.0 / dz) : Infinity;

    var tMaxX = stepX > 0 ? ((bx + 1 - ox) / dx) : (stepX < 0 ? ((ox - bx) / -dx) : Infinity);
    var tMaxY = stepY > 0 ? ((by + 1 - oy) / dy) : (stepY < 0 ? ((oy - by) / -dy) : Infinity);
    var tMaxZ = stepZ > 0 ? ((bz + 1 - oz) / dz) : (stepZ < 0 ? ((oz - bz) / -dz) : Infinity);

    var t = 0;
    var nx = 0, ny = 0, nz = 0;
    var maxSteps = Math.ceil(maxDist * 3) + 6;

    for (var i = 0; i < maxSteps && t <= maxDist; i++) {
      if (i > 0 && blockPredicate(world, bx, by, bz, oy + dy * t)) {
        return {
          dist: t,
          bx: bx, by: by, bz: bz,
          nx: nx, ny: ny, nz: nz,
          hitPos: [ox + dx * t, oy + dy * t, oz + dz * t]
        };
      }
      if (tMaxX < tMaxY && tMaxX < tMaxZ) {
        t = tMaxX;
        tMaxX += tDeltaX;
        bx += stepX;
        nx = -stepX; ny = 0; nz = 0;
      } else if (tMaxY < tMaxZ) {
        t = tMaxY;
        tMaxY += tDeltaY;
        by += stepY;
        nx = 0; ny = -stepY; nz = 0;
      } else {
        t = tMaxZ;
        tMaxZ += tDeltaZ;
        bz += stepZ;
        nx = 0; ny = 0; nz = -stepZ;
      }
    }
    return null;
  }

  function hasLineOfSight(world, x0, y0, z0, x1, y1, z1) {
    if (!world) return true;
    var dx = x1 - x0;
    var dy = y1 - y0;
    var dz = z1 - z0;
    var dist = Math.hypot(dx, dy, dz);
    if (dist < 0.08) return true;
    var hit = traceVoxels(world, x0, y0, z0, dx, dy, dz, dist - 0.05, function (w, bx, by, bz) {
      return isOpaqueForLOS(w, bx, by, bz);
    });
    return hit === null;
  }

  function raycastBlockDistance(world, origin, dir, maxDist) {
    if (!world) return maxDist;
    var ox = Array.isArray(origin) ? origin[0] : origin.x;
    var oy = Array.isArray(origin) ? origin[1] : origin.y;
    var oz = Array.isArray(origin) ? origin[2] : origin.z;
    var dx = Array.isArray(dir) ? dir[0] : dir.x;
    var dy = Array.isArray(dir) ? dir[1] : dir.y;
    var dz = Array.isArray(dir) ? dir[2] : dir.z;
    var hit = traceVoxels(world, ox, oy, oz, dx, dy, dz, maxDist, function (w, bx, by, bz, hitY) {
      var bh = getBlockCollisionHeight(w, bx, by, bz);
      return bh > 0 && hitY <= by + bh + 0.01;
    });
    return hit ? hit.dist : maxDist;
  }

  function canStepUp1Block(world, mob, dirX, dirZ) {
    if (!world || !mob) return false;
    var hw = mob.hw;
    var h = mob.h;

    if (!isAABBFree(world, mob.x, mob.y + 0.02, mob.z, hw, h + 1.12)) {
      return false;
    }

    var distA = Math.max(0.38, Math.min(0.65, hw + 0.18));
    var distB = Math.max(0.55, Math.min(0.95, hw + 0.38));
    var sxA = mob.x + dirX * distA;
    var szA = mob.z + dirZ * distA;
    var sxB = mob.x + dirX * distB;
    var szB = mob.z + dirZ * distB;

    if (!isAABBFree(world, sxA, mob.y + 1.05, szA, hw, h)) return false;
    if (!isAABBFree(world, sxB, mob.y + 1.05, szB, hw, h)) return false;
    if (!mob.fireImmune) {
      if (hasHazardInAABB(world, sxB, mob.y + 1.05, szB, hw, h, false)) return false;
      if (hasHazardUnderFootprint(world, sxB, mob.y + 1.05, szB, hw, false)) return false;
    }

    var hasLedge = hasGroundSupport(world, sxA, mob.y + 1.0, szA, hw) ||
                   hasGroundSupport(world, sxB, mob.y + 1.0, szB, hw);
    if (!hasLedge) return false;
    if (isStandingOnLeaves(world, sxB, mob.y + 1.0, szB, hw)) return false;
    return true;
  }

  // Checks if mob is suffocating inside opaque solid blocks (when unable to escape)
  function updateMobSuffocation(world, mob, dt, onDamage) {
    if (!world || !mob || !mob.alive || mob.type === 'ender_dragon') return false;
    var hb = getMobHitbox(mob);
    var eyeY = mob.y + hb.eyeHeight;
    var bx = Math.floor(mob.x);
    var by = Math.floor(eyeY);
    var bz = Math.floor(mob.z);
    if (isOpaqueForLOS(world, bx, by, bz)) {
      mob.suffocateTimer = (mob.suffocateTimer || 0) + dt;
      if (mob.suffocateTimer + 1e-6 >= 0.5) {
        mob.suffocateTimer = Math.max(0, mob.suffocateTimer - 0.5);
        if (typeof onDamage === 'function') {
          onDamage(mob, 1, 'suffocation');
        }
        return true;
      }
    } else {
      mob.suffocateTimer = 0;
    }
    return false;
  }

  // Smooth water surface query & swimming buoyancy (eliminates surface bob-jitter)
  function computeWaterSwimming(world, mob, dt) {
    if (!world || !mob || mob.aquatic || mob.flying) {
      return { inWater: false, submerged: false, surfaceY: null };
    }
    var feetWater = isWaterAt(world, mob.x, mob.y + 0.12, mob.z);
    var torsoWater = isWaterAt(world, mob.x, mob.y + Math.min(mob.h * 0.5, 0.55), mob.z);
    var eyeWater = isWaterAt(world, mob.x, mob.y + mob.h * 0.85, mob.z);
    var inWater = feetWater || torsoWater;

    if (!inWater) {
      mob.airTimer = Math.min(15.0, (mob.airTimer !== undefined ? mob.airTimer : 15.0) + dt * 4.0);
      return { inWater: false, submerged: false, surfaceY: null };
    }

    // Find top water surface block above mob feet (up to 4 blocks)
    var bx = Math.floor(mob.x);
    var bz = Math.floor(mob.z);
    var surfaceY = Math.floor(mob.y + 0.12) + 0.88;
    for (var y = Math.floor(mob.y); y <= Math.floor(mob.y + mob.h + 2); y++) {
      if (isWaterAt(world, bx, y, bz) && !isWaterAt(world, bx, y + 1, bz)) {
        surfaceY = y + 0.88;
        break;
      }
    }

    // Target floating depth keeps head smoothly above surface without rapid toggling
    var targetFloatY = surfaceY - Math.min(mob.h * 0.58, 0.72);
    var dy = targetFloatY - mob.y;
    var desiredVy = clamp(dy * 5.0, -2.4, 2.8);
    mob.vy += (desiredVy - mob.vy) * Math.min(1, dt * 8.5);
    mob.vx *= Math.exp(-2.0 * dt);
    mob.vz *= Math.exp(-2.0 * dt);

    if (eyeWater) {
      mob.airTimer = Math.max(0, (mob.airTimer !== undefined ? mob.airTimer : 15.0) - dt);
    } else {
      mob.airTimer = Math.min(15.0, (mob.airTimer !== undefined ? mob.airTimer : 15.0) + dt * 4.0);
    }

    return { inWater: true, submerged: eyeWater, surfaceY: surfaceY };
  }

  // =========================================================================
  // 2. Bounded 3D Step-Aware A* Voxel Pathfinder & Smooth Steering
  // =========================================================================

  var CARDINAL_DIRS = [
    [1, 0], [-1, 0], [0, 1], [0, -1]
  ];
  var ALL_DIRS_8 = [
    [1, 0, 1.0], [-1, 0, 1.0], [0, 1, 1.0], [0, -1, 1.0],
    [1, 1, 1.4142], [-1, 1, 1.4142], [1, -1, 1.4142], [-1, -1, 1.4142]
  ];

  function resolveTileGroundY(world, bx, approxY, bz, hw, h, opts) {
    var maxUp = opts.allowStepUp ? 1 : 0;
    var maxDown = opts.maxDrop;
    var fireImmune = !!opts.fireImmune;
    var allowWater = opts.allowWater !== false;

    for (var dy = maxUp; dy >= -maxDown; dy--) {
      var gy = approxY + dy;
      if (gy < 2 || gy + h > 125) continue;
      var cx = bx + 0.5;
      var cz = bz + 0.5;

      // Check water swim tile (valid even without solid floor directly beneath)
      var inWaterTile = isWaterAt(world, cx, gy + 0.15, cz);
      var bh = getBlockCollisionHeight(world, bx, gy - 1, bz);

      if (bh > 1.05) continue; // never stand on 1.5-block fence tops
      if (!inWaterTile && bh <= 0) continue;

      var standY = inWaterTile && bh <= 0 ? gy : (gy - 1 + bh);
      if (standY - approxY > 1.05) continue;

      if (!isAABBFree(world, cx, standY, cz, hw, h)) continue;
      if (!fireImmune && (hasHazardInAABB(world, cx, standY, cz, hw, h, false) ||
          hasHazardUnderFootprint(world, cx, standY, cz, hw, false))) {
        continue;
      }
      if (inWaterTile && !allowWater) continue;

      var groundId = getBlockId(world, bx, gy - 1, bz);
      if (!opts.allowLeaves && isLeafBlockId(groundId)) continue;

      return { y: standY, gy: Math.floor(standY), isWater: inWaterTile };
    }
    return null;
  }

  function computePath(world, startPos, goalPos, mobOrSpec, opts) {
    if (!world || !startPos || !goalPos) return null;
    var o = opts || {};
    var maxNodes = safeNum(o.maxNodes, 180);
    var maxRange = safeNum(o.maxRange, 24);
    var hw = mobOrSpec && typeof mobOrSpec.hw === 'number' ? mobOrSpec.hw : 0.30;
    var h = mobOrSpec && typeof mobOrSpec.h === 'number' ? mobOrSpec.h : 1.85;
    var maxDrop = (mobOrSpec && mobOrSpec.slowFall) ? 8 : safeNum(o.maxDrop, 3);
    var fireImmune = !!(mobOrSpec && mobOrSpec.fireImmune);
    var allowWater = o.allowWater !== false && !(mobOrSpec && mobOrSpec.type === 'enderman');
    var allowLeaves = !!o.allowLeaves;

    var sx = Math.floor(startPos[0]);
    var sy = Math.floor(startPos[1] + 0.05);
    var sz = Math.floor(startPos[2]);
    var gx = Math.floor(goalPos[0]);
    var gy = Math.floor(goalPos[1] + 0.05);
    var gz = Math.floor(goalPos[2]);

    if (Math.hypot(gx - sx, gz - sz) > maxRange * 1.5) return null;
    if (sx === gx && sz === gz && Math.abs(sy - gy) <= 1) {
      return [{ x: goalPos[0], y: goalPos[1], z: goalPos[2] }];
    }

    var tileOpts = {
      allowStepUp: true,
      maxDrop: maxDrop,
      fireImmune: fireImmune,
      allowWater: allowWater,
      allowLeaves: allowLeaves
    };

    var keyOf = function (x, y, z) { return x + ',' + y + ',' + z; };
    var heuristic = function (x, y, z) {
      var dx = Math.abs(gx - x);
      var dz = Math.abs(gz - z);
      var dy = Math.abs(gy - y);
      return (dx + dz) + (1.4142 - 2.0) * Math.min(dx, dz) + dy * 1.15;
    };

    var startKey = keyOf(sx, sy, sz);
    var open = [{
      x: sx, y: sy, z: sz,
      standY: startPos[1],
      key: startKey,
      g: 0,
      f: heuristic(sx, sy, sz),
      parent: null
    }];
    var gScore = Object.create(null);
    gScore[startKey] = 0;
    var closed = Object.create(null);

    var bestClosest = open[0];
    var bestClosestH = open[0].f;
    var expanded = 0;

    while (open.length > 0 && expanded < maxNodes) {
      // Pop lowest f-score node
      var bestIdx = 0;
      for (var i = 1; i < open.length; i++) {
        if (open[i].f < open[bestIdx].f) bestIdx = i;
      }
      var cur = open[bestIdx];
      open[bestIdx] = open[open.length - 1];
      open.pop();

      if (closed[cur.key]) continue;
      closed[cur.key] = true;
      expanded++;

      var hCur = heuristic(cur.x, cur.y, cur.z);
      if (hCur < bestClosestH) {
        bestClosestH = hCur;
        bestClosest = cur;
      }

      if (cur.x === gx && cur.z === gz && Math.abs(cur.y - gy) <= 1) {
        bestClosest = cur;
        break;
      }

      // Check cardinal walkability first so diagonals never clip solid corners
      var cardOk = [false, false, false, false];
      for (var ci = 0; ci < 4; ci++) {
        var cdx = CARDINAL_DIRS[ci][0];
        var cdz = CARDINAL_DIRS[ci][1];
        var cnx = cur.x + cdx;
        var cnz = cur.z + cdz;
        if (Math.abs(cnx - sx) > maxRange || Math.abs(cnz - sz) > maxRange) continue;
        var cTile = resolveTileGroundY(world, cnx, cur.y, cnz, hw, h, tileOpts);
        if (!cTile) continue;
        // Stepping up requires headroom above the source tile too
        if (cTile.y > cur.standY + 0.15 && !isAABBFree(world, cur.x + 0.5, cur.standY + 0.02, cur.z + 0.5, hw, h + 1.12)) {
          continue;
        }
        cardOk[ci] = true;

        var cKey = keyOf(cnx, cTile.gy, cnz);
        if (closed[cKey]) continue;
        var stepCost = 1.0 + (cTile.y > cur.standY + 0.15 ? 0.35 : 0) + (cTile.isWater ? 1.8 : 0);
        var tentG = cur.g + stepCost;
        if (gScore[cKey] === undefined || tentG < gScore[cKey]) {
          gScore[cKey] = tentG;
          open.push({
            x: cnx, y: cTile.gy, z: cnz,
            standY: cTile.y,
            key: cKey,
            g: tentG,
            f: tentG + heuristic(cnx, cTile.gy, cnz),
            parent: cur
          });
        }
      }

      // Diagonal moves only when BOTH flanking cardinals are clear (prevents corner clipping)
      // cardOk indices: 0:(+1,0), 1:(-1,0), 2:(0,+1), 3:(0,-1)
      var diagDefs = [
        [1, 1, 0, 2],
        [-1, 1, 1, 2],
        [1, -1, 0, 3],
        [-1, -1, 1, 3]
      ];
      for (var di = 0; di < 4; di++) {
        var d = diagDefs[di];
        if (!cardOk[d[2]] || !cardOk[d[3]]) continue;
        var dnx = cur.x + d[0];
        var dnz = cur.z + d[1];
        if (Math.abs(dnx - sx) > maxRange || Math.abs(dnz - sz) > maxRange) continue;
        var dTile = resolveTileGroundY(world, dnx, cur.y, dnz, hw, h, tileOpts);
        if (!dTile) continue;
        if (Math.abs(dTile.y - cur.standY) > 0.55) continue; // avoid risky diagonal step-ups
        var dKey = keyOf(dnx, dTile.gy, dnz);
        if (closed[dKey]) continue;
        var dCost = 1.4142 + (dTile.isWater ? 2.2 : 0);
        var dTentG = cur.g + dCost;
        if (gScore[dKey] === undefined || dTentG < gScore[dKey]) {
          gScore[dKey] = dTentG;
          open.push({
            x: dnx, y: dTile.gy, z: dnz,
            standY: dTile.y,
            key: dKey,
            g: dTentG,
            f: dTentG + heuristic(dnx, dTile.gy, dnz),
            parent: cur
          });
        }
      }
    }

    if (!bestClosest || bestClosest.parent === null) return null;

    var raw = [];
    var node = bestClosest;
    while (node && node.parent !== null) {
      raw.push({ x: node.x + 0.5, y: node.standY, z: node.z + 0.5 });
      node = node.parent;
    }
    raw.reverse();
    return raw;
  }

  // Per-mob path navigator with caching, waypoint advancement & anti-jitter steering
  function updateMobNavigation(world, mob, goalPos, dt, opts) {
    if (!mob || !goalPos) return null;
    var o = opts || {};
    var repathInterval = safeNum(o.repathInterval, 0.45);
    var reachDist = safeNum(o.waypointRadius, 0.55);

    mob._pathTimer = Math.max(0, (mob._pathTimer || 0) - dt);
    var lastGoal = mob._pathGoal;
    var goalMoved = !lastGoal || Math.hypot(goalPos[0] - lastGoal[0], goalPos[1] - lastGoal[1], goalPos[2] - lastGoal[2]) > 1.35;

    if (!mob._path || mob._pathIndex >= mob._path.length || (mob._pathTimer <= 0 && goalMoved) || mob._pathForceRecompute) {
      mob._path = computePath(world, [mob.x, mob.y, mob.z], goalPos, mob, o);
      mob._pathIndex = 0;
      mob._pathGoal = [goalPos[0], goalPos[1], goalPos[2]];
      mob._pathTimer = repathInterval;
      mob._pathForceRecompute = false;
    }

    var path = mob._path;
    if (!path || path.length === 0) {
      var directDx = goalPos[0] - mob.x;
      var directDz = goalPos[2] - mob.z;
      var directH = Math.hypot(directDx, directDz);
      return {
        hasPath: false,
        waypoint: { x: goalPos[0], y: goalPos[1], z: goalPos[2] },
        yaw: directH > 0.18 ? Math.atan2(directDx, -directDz) : mob.yaw,
        needsJump: false,
        distToWaypoint: directH
      };
    }

    // Advance passed waypoints smoothly
    while (mob._pathIndex < path.length - 1) {
      var wpCur = path[mob._pathIndex];
      var wd = Math.hypot(wpCur.x - mob.x, wpCur.z - mob.z);
      var wy = Math.abs(wpCur.y - mob.y);
      if (wd <= reachDist && wy <= 0.85) {
        mob._pathIndex++;
      } else {
        break;
      }
    }

    var wp = path[mob._pathIndex];
    var dx = wp.x - mob.x;
    var dz = wp.z - mob.z;
    var hDist = Math.hypot(dx, dz);
    var needsJump = (wp.y > mob.y + 0.45) && hDist < 1.35;

    return {
      hasPath: true,
      waypoint: wp,
      yaw: hDist > 0.18 ? Math.atan2(dx, -dz) : mob.yaw,
      needsJump: needsJump,
      distToWaypoint: hDist,
      remainingNodes: path.length - mob._pathIndex
    };
  }

  // =========================================================================
  // 3. Java-Authentic Mob AI Behaviors
  // =========================================================================

  function getTemptFoodIds(mobType) {
    var I = getItems();
    switch (String(mobType || '').toLowerCase()) {
      case 'pig':
        return [I.CARROT, I.GOLDEN_CARROT, I.POTATO, I.BEETROOT].filter(Boolean);
      case 'rabbit':
        return [I.CARROT, I.GOLDEN_CARROT].filter(Boolean);
      case 'cow':
      case 'sheep':
        return [I.WHEAT_ITEM].filter(Boolean);
      case 'chicken':
        return [I.WHEAT_SEEDS].filter(Boolean);
      case 'horse':
        return [I.GOLDEN_APPLE, I.GOLDEN_CARROT, I.APPLE, I.WHEAT_ITEM, I.SUGAR].filter(Boolean);
      case 'wolf':
        return [
          I.BONE, I.RAW_PORK, I.COOKED_PORK, I.RAW_BEEF, I.COOKED_BEEF,
          I.RAW_CHICKEN, I.COOKED_CHICKEN, I.RAW_MUTTON, I.COOKED_MUTTON,
          I.RAW_RABBIT, I.COOKED_RABBIT, I.ROTTEN_FLESH
        ].filter(Boolean);
      default:
        return [];
    }
  }

  function isWolfMeatItem(itemId) {
    var I = getItems();
    if (!itemId) return false;
    return (
      itemId === I.RAW_PORK || itemId === I.COOKED_PORK ||
      itemId === I.RAW_BEEF || itemId === I.COOKED_BEEF ||
      itemId === I.RAW_CHICKEN || itemId === I.COOKED_CHICKEN ||
      itemId === I.RAW_MUTTON || itemId === I.COOKED_MUTTON ||
      itemId === I.RAW_RABBIT || itemId === I.COOKED_RABBIT ||
      itemId === I.ROTTEN_FLESH
    );
  }

  var SHEEP_WOOL_COLORS = {
    white: 'WOOL',
    red: 'WOOL_RED',
    blue: 'WOOL_BLUE',
    green: 'WOOL_GREEN',
    yellow: 'WOOL_YELLOW',
    black: 'WOOL_BLACK',
    purple: 'WOOL_PURPLE',
    cyan: 'WOOL_CYAN'
  };

  function getSheepWoolId(mob) {
    var B = getBlocks();
    if (mob && mob.woolBlockId) return mob.woolBlockId;
    if (mob && mob.woolColor) {
      var k = SHEEP_WOOL_COLORS[String(mob.woolColor).toLowerCase()];
      if (k && B[k]) return B[k];
    }
    return B.WOOL || 42;
  }

  function getHeldItemIds(player) {
    var ids = [];
    if (!player) return ids;
    if (typeof player.heldItemId === 'number' && player.heldItemId > 0) ids.push(player.heldItemId);
    if (player.inventory) {
      var sel = typeof player.inventory.getSelected === 'function' ? player.inventory.getSelected() : null;
      if (sel && sel.id > 0) ids.push(sel.id);
      var off = typeof player.inventory.getOffhand === 'function' ? player.inventory.getOffhand() : player.inventory.offhand;
      if (off && off.id > 0) ids.push(off.id);
    }
    return ids;
  }

  function isPlayerTemptingMob(world, mob, player, maxDist) {
    if (!mob || !player || player.dead) return false;
    var foods = getTemptFoodIds(mob.type);
    if (foods.length === 0) return false;
    var heldIds = getHeldItemIds(player);
    var match = false;
    for (var i = 0; i < heldIds.length; i++) {
      if (foods.indexOf(heldIds[i]) >= 0) { match = true; break; }
    }
    if (!match) return false;

    var px = player.x !== undefined ? player.x : (player.pos ? player.pos[0] : 0);
    var py = player.y !== undefined ? player.y : (player.pos ? player.pos[1] : 0);
    var pz = player.z !== undefined ? player.z : (player.pos ? player.pos[2] : 0);
    var limit = safeNum(maxDist, 10.0);
    if (Math.hypot(px - mob.x, py - mob.y, pz - mob.z) > limit) return false;

    var hb = getMobHitbox(mob);
    return hasLineOfSight(world, mob.x, mob.y + hb.eyeHeight, mob.z, px, py + 1.5, pz);
  }

  function evaluateHostileAggro(world, mob, playerPos, targetable, dt, detectScale) {
    if (!mob || !playerPos || !targetable) {
      mob.lastSeenTimer = Math.max(0, (mob.lastSeenTimer || 0) - dt);
      return { aggro: false, hasLOS: false, dist: Infinity, targetPos: null };
    }
    var pdx = playerPos[0] - mob.x;
    var pdy = playerPos[1] - mob.y;
    var pdz = playerPos[2] - mob.z;
    var dist = Math.hypot(pdx, pdy, pdz);
    var range = (mob.chaseDist || 16) * safeNum(detectScale, 1.0);
    var hb = getMobHitbox(mob);

    if (dist > range * 1.25) {
      mob.lastSeenTimer = Math.max(0, (mob.lastSeenTimer || 0) - dt);
      return { aggro: false, hasLOS: false, dist: dist, targetPos: null };
    }

    var hasLOS = dist <= range && hasLineOfSight(
      world,
      mob.x, mob.y + hb.eyeHeight, mob.z,
      playerPos[0], playerPos[1] + 1.5, playerPos[2]
    );

    if (hasLOS || dist <= 3.2) {
      mob.lastSeenPos = [playerPos[0], playerPos[1], playerPos[2]];
      mob.lastSeenTimer = 4.0;
      return { aggro: true, hasLOS: hasLOS, dist: dist, targetPos: playerPos };
    }

    if ((mob.lastSeenTimer || 0) > 0 && mob.lastSeenPos) {
      mob.lastSeenTimer = Math.max(0, mob.lastSeenTimer - dt);
      if (mob.lastSeenTimer > 0) {
        return { aggro: true, hasLOS: false, dist: dist, targetPos: mob.lastSeenPos };
      }
    }

    return { aggro: false, hasLOS: false, dist: dist, targetPos: null };
  }

  // Authentic Creeper AI: LOS-checked fuse ignite (<=3.0), smooth swell-down cancel (>7.0 or lost LOS), explosion
  function updateCreeperAI(world, mob, playerPos, targetable, dt, detectScale) {
    var sense = evaluateHostileAggro(world, mob, playerPos, targetable, dt, detectScale);
    var fuseDur = mob.fuseDuration || CREEPER_FUSE_DURATION;
    var ignitedNow = false;
    var canceledNow = false;
    var exploded = false;
    var desiredSpeed = 0;
    var goalPos = null;

    if (mob.fusing) {
      if (!targetable || !playerPos || sense.dist > CREEPER_CANCEL_DIST || !sense.hasLOS) {
        mob.fusing = false;
        canceledNow = true;
      } else {
        mob.fuseTimer = (mob.fuseTimer || 0) + dt;
        desiredSpeed = 0;
        if (mob.fuseTimer >= fuseDur) {
          exploded = true;
        }
      }
    } else {
      // Smooth deflation when fuse cancels (matches Java Creeper swell-down)
      if ((mob.fuseTimer || 0) > 0) {
        mob.fuseTimer = Math.max(0, mob.fuseTimer - dt);
      }
      if (sense.aggro) {
        if (sense.hasLOS && sense.dist <= CREEPER_IGNITE_DIST) {
          mob.fusing = true;
          ignitedNow = true;
          desiredSpeed = 0;
        } else {
          desiredSpeed = mob.speed || 2.45;
          goalPos = sense.targetPos;
        }
      }
    }

    return {
      aggro: sense.aggro,
      hasLOS: sense.hasLOS,
      fusing: !!mob.fusing,
      fuseProgress: clamp((mob.fuseTimer || 0) / fuseDur, 0, 1),
      ignitedNow: ignitedNow,
      canceledNow: canceledNow,
      exploded: exploded,
      blastRadius: mob.charged ? CREEPER_CHARGED_RADIUS : CREEPER_BLAST_RADIUS,
      desiredSpeed: desiredSpeed,
      goalPos: goalPos
    };
  }

  // Ballistic bow aim solver for Skeletons (accounts for gravity + optional target lead)
  function computeBallisticAim(shooterPos, targetPos, arrowSpeed, gravity, targetVel, spreadRad) {
    var g = safeNum(gravity, ARROW_GRAVITY);
    var spd = Math.max(8.0, safeNum(arrowSpeed, 26.0));
    var dx = targetPos[0] - shooterPos[0];
    var dy = targetPos[1] - shooterPos[1];
    var dz = targetPos[2] - shooterPos[2];
    var hDist = Math.hypot(dx, dz);

    // Lead moving target by estimated flight time
    if (targetVel) {
      var estT = clamp(hDist / spd, 0, 1.2);
      dx += safeNum(targetVel[0], 0) * estT * 0.55;
      dz += safeNum(targetVel[2], 0) * estT * 0.55;
      hDist = Math.hypot(dx, dz);
    }

    // Solve low-arc ballistic elevation angle tan(theta) = (v^2 - sqrt(v^4 - g*(g*x^2 + 2*y*v^2))) / (g*x)
    var pitch;
    if (hDist < 0.05) {
      pitch = dy >= 0 ? HALF_PI * 0.8 : -HALF_PI * 0.8;
    } else {
      var v2 = spd * spd;
      var disc = v2 * v2 - g * (g * hDist * hDist + 2 * dy * v2);
      if (disc >= 0) {
        pitch = Math.atan((v2 - Math.sqrt(disc)) / (g * hDist));
      } else {
        pitch = Math.PI * 0.25; // max range 45 deg
      }
    }
    pitch = clamp(pitch, -1.25, 1.25);

    var yaw = Math.atan2(dx, -dz);
    var spread = safeNum(spreadRad, 0);
    if (spread > 0) {
      yaw += (Math.random() - 0.5) * 2 * spread;
      pitch += (Math.random() - 0.5) * 2 * spread;
    }

    var cosP = Math.cos(pitch);
    var dirX = Math.sin(yaw) * cosP;
    var dirY = Math.sin(pitch);
    var dirZ = -Math.cos(yaw) * cosP;

    return {
      vx: dirX * spd,
      vy: dirY * spd,
      vz: dirZ * spd,
      yaw: yaw,
      pitch: pitch,
      speed: spd
    };
  }

  // Authentic Skeleton AI: LOS-checked bow draw, ballistic aim, safe strafe + retreat when crowded
  function updateSkeletonAI(world, mob, playerPos, playerVel, targetable, dt, detectScale) {
    var sense = evaluateHostileAggro(world, mob, playerPos, targetable, dt, detectScale);
    var shouldFire = false;
    var shot = null;
    var desiredSpeed = 0;
    var moveYaw = mob.yaw;
    var goalPos = null;

    if (!sense.aggro) {
      mob.bowCharge = Math.max(0, (mob.bowCharge || 0) - dt * 2.0);
      return { aggro: false, hasLOS: false, shouldFire: false, shot: null, desiredSpeed: 0, moveYaw: mob.yaw, goalPos: null };
    }

    var pdx = playerPos[0] - mob.x;
    var pdz = playerPos[2] - mob.z;
    var faceYaw = Math.hypot(pdx, pdz) > 0.18 ? Math.atan2(pdx, -pdz) : mob.yaw;

    if (!sense.hasLOS || sense.dist > 14.0) {
      // Chase via pathfinder to establish LOS & shooting range
      mob.bowCharge = Math.max(0, (mob.bowCharge || 0) - dt * 1.5);
      desiredSpeed = mob.speed || 2.55;
      moveYaw = faceYaw;
      goalPos = sense.targetPos;
    } else {
      // Combat strafe + bow draw cycle
      mob.strafeTimer = (mob.strafeTimer || 0) - dt;
      if (mob.strafeTimer <= 0) {
        mob.strafeDir = (mob.strafeDir || 1) * (Math.random() < 0.65 ? -1 : 1);
        mob.strafeTimer = 1.4 + Math.random() * 1.4;
      }

      var strafeAngle = faceYaw + HALF_PI * (mob.strafeDir || 1);
      if (sense.dist < 4.5) {
        // Back away while strafing
        strafeAngle = wrapAngle(faceYaw + Math.PI + (mob.strafeDir || 1) * 0.45);
      }

      // Probe strafe tile so skeleton never strafes off a cliff or into lava/walls
      var sdx = Math.sin(strafeAngle);
      var sdz = -Math.cos(strafeAngle);
      var probeX = mob.x + sdx * 0.9;
      var probeZ = mob.z + sdz * 0.9;
      var strafeSafe = isAABBFree(world, probeX, mob.y + 0.02, probeZ, mob.hw, mob.h) &&
                       !hasHazardUnderFootprint(world, probeX, mob.y, probeZ, mob.hw, false) &&
                       getDropDepth(world, probeX, mob.y, probeZ, 4) <= 3;

      if (!strafeSafe) {
        mob.strafeDir = -(mob.strafeDir || 1);
        strafeAngle = faceYaw + HALF_PI * mob.strafeDir;
        var altX = mob.x + Math.sin(strafeAngle) * 0.9;
        var altZ = mob.z - Math.cos(strafeAngle) * 0.9;
        strafeSafe = isAABBFree(world, altX, mob.y + 0.02, altZ, mob.hw, mob.h) &&
                     !hasHazardUnderFootprint(world, altX, mob.y, altZ, mob.hw, false) &&
                     getDropDepth(world, altX, mob.y, altZ, 4) <= 3;
      }

      desiredSpeed = strafeSafe ? (mob.speed || 2.55) * 0.55 : 0;
      moveYaw = strafeAngle;

      // Draw bow visually (mob.bowCharge read by models.js) & shoot when ready
      if ((mob.shootCooldown || 0) <= 0) {
        mob.bowCharge = Math.min(1.0, (mob.bowCharge || 0) + dt / 0.85);
        if (mob.bowCharge >= 1.0) {
          shouldFire = true;
          mob.bowCharge = 0;
          mob.shootCooldown = 1.65;
          var origin = [mob.x + Math.sin(faceYaw) * 0.4, mob.y + 1.52, mob.z - Math.cos(faceYaw) * 0.4];
          var targetAim = [playerPos[0], playerPos[1] + 1.15, playerPos[2]];
          shot = computeBallisticAim(origin, targetAim, 28.0, ARROW_GRAVITY, playerVel, 0.035);
          shot.origin = origin;
        }
      } else {
        mob.bowCharge = Math.max(0, (mob.bowCharge || 0) - dt * 2.5);
      }
    }

    return {
      aggro: true,
      hasLOS: sense.hasLOS,
      faceYaw: faceYaw,
      moveYaw: moveYaw,
      desiredSpeed: desiredSpeed,
      shouldFire: shouldFire,
      shot: shot,
      goalPos: goalPos
    };
  }

  // Authentic Spider AI: daylight neutrality, safe leap pounce, clean wall climb + ledge mantle
  function updateSpiderAI(world, mob, playerPos, targetable, dt, isBrightDay, detectScale, hitWall) {
    if (isBrightDay && !mob.provoked) {
      mob.climbing = false;
      return { aggro: false, leaped: false, climbing: false, desiredSpeed: 0, goalPos: null };
    }

    var sense = evaluateHostileAggro(world, mob, playerPos, targetable, dt, detectScale);
    if (!sense.aggro) {
      mob.climbing = false;
      return { aggro: false, leaped: false, climbing: false, desiredSpeed: 0, goalPos: null };
    }

    var leaped = false;
    var climbing = false;
    var pdx = playerPos[0] - mob.x;
    var pdz = playerPos[2] - mob.z;
    var hDist = Math.hypot(pdx, pdz);
    var faceYaw = hDist > 0.18 ? Math.atan2(pdx, -pdz) : mob.yaw;

    // Pounce leap when in mid-range with clear headroom & LOS
    mob.leapCooldown = Math.max(0, (mob.leapCooldown || 0) - dt);
    if (mob.onGround && sense.hasLOS && sense.dist >= 2.1 && sense.dist <= 4.8 &&
        mob.leapCooldown <= 0 && isAABBFree(world, mob.x, mob.y + 0.05, mob.z, mob.hw, mob.h + 1.1)) {
      var lDirX = hDist > 0.01 ? pdx / hDist : Math.sin(faceYaw);
      var lDirZ = hDist > 0.01 ? pdz / hDist : -Math.cos(faceYaw);
      mob.vx = lDirX * (mob.speed || 3.35) * 1.65;
      mob.vz = lDirZ * (mob.speed || 3.35) * 1.65;
      mob.vy = 6.2;
      mob.onGround = false;
      mob.leapCooldown = 1.4;
      leaped = true;
    }

    // Wall climb + top-edge mantle push
    if (!leaped && hitWall && isAABBFree(world, mob.x, mob.y + 0.18, mob.z, mob.hw, mob.h)) {
      climbing = true;
      mob.climbing = true;
      mob.vy = 4.3;
      mob.onGround = false;
      // Check if we're near the top lip of the wall -> nudge forward onto the ledge!
      var fwdX = Math.sin(faceYaw);
      var fwdZ = -Math.cos(faceYaw);
      if (isAABBFree(world, mob.x + fwdX * 0.55, mob.y + 0.25, mob.z + fwdZ * 0.55, mob.hw, mob.h)) {
        mob.vx = fwdX * (mob.speed || 3.35) * 0.85;
        mob.vz = fwdZ * (mob.speed || 3.35) * 0.85;
      }
    } else {
      mob.climbing = false;
    }

    return {
      aggro: true,
      hasLOS: sense.hasLOS,
      leaped: leaped,
      climbing: climbing,
      faceYaw: faceYaw,
      desiredSpeed: sense.dist > 1.1 ? (mob.speed || 3.35) : 0,
      goalPos: sense.targetPos
    };
  }

  // Authentic Enderman Stare & Safe Teleport
  function checkEndermanStare(world, mob, player, playerPos, playerLook, dt) {
    if (!mob || !playerPos || !playerLook || !mob.alive) return false;
    if (player && (player.wearingPumpkin || player.dead || player.gameMode === 'creative')) {
      mob._stareAccum = 0;
      return false;
    }
    var eyeX = playerPos[0];
    var eyeY = playerPos[1] + 1.62;
    var eyeZ = playerPos[2];
    var headX = mob.x;
    var headY = mob.y + 2.55;
    var headZ = mob.z;

    var dx = headX - eyeX;
    var dy = headY - eyeY;
    var dz = headZ - eyeZ;
    var dist = Math.hypot(dx, dy, dz);
    if (dist < 1.2 || dist > ENDERMAN_STARE_RANGE) {
      mob._stareAccum = 0;
      return false;
    }
    var dot = (dx / dist) * playerLook[0] + (dy / dist) * playerLook[1] + (dz / dist) * playerLook[2];
    if (dot < ENDERMAN_STARE_DOT) {
      mob._stareAccum = Math.max(0, (mob._stareAccum || 0) - dt * 2.0);
      return false;
    }
    if (!hasLineOfSight(world, eyeX, eyeY, eyeZ, headX, headY, headZ)) {
      mob._stareAccum = 0;
      return false;
    }
    mob._stareAccum = (mob._stareAccum || 0) + dt;
    if (mob._stareAccum >= ENDERMAN_STARE_MIN_SEC) {
      mob.angry = true;
      mob.screaming = true;
      mob.jawOpen = 1.0;
      return true;
    }
    return false;
  }

  function findEndermanTeleportPos(world, mob, centerX, centerZ, minRad, maxRad, rng) {
    if (!world || !mob) return null;
    var rand = typeof rng === 'function' ? rng : Math.random;
    var rMin = safeNum(minRad, 4.0);
    var rMax = safeNum(maxRad, 14.0);
    var hb = getMobHitbox(mob);
    var hw = mob.hw || hb.hw;
    var h = mob.h || hb.h;
    var startY = Math.min(120, Math.floor(mob.y) + 10);
    var minY = Math.max(2, Math.floor(mob.y) - 10);

    for (var attempt = 0; attempt < 24; attempt++) {
      var ang = rand() * TWO_PI;
      var rad = rMin + rand() * (rMax - rMin);
      var bx = Math.floor(centerX + Math.cos(ang) * rad);
      var bz = Math.floor(centerZ + Math.sin(ang) * rad);
      var cx = bx + 0.5;
      var cz = bz + 0.5;

      for (var y = startY; y >= minY; y--) {
        var bh = getBlockCollisionHeight(world, bx, y - 1, bz);
        if (bh <= 0 || bh > 1.05) continue;
        var groundId = getBlockId(world, bx, y - 1, bz);
        if (isLeafBlockId(groundId) || isHazardBlockId(groundId)) continue;
        var ty = (y - 1) + bh;
        if (!isAABBFree(world, cx, ty, cz, hw, h)) continue;
        // Endermen strictly reject water and hazards
        if (hasHazardInAABB(world, cx, ty, cz, hw, h, true)) continue;
        if (hasHazardUnderFootprint(world, cx, ty, cz, hw, true)) continue;
        return { x: cx, y: ty, z: cz };
      }
    }
    return null;
  }

  // Authentic Passive Animal AI: breeding > panic flee > food tempting > calm wander/graze
  function updatePassiveAnimalAI(world, mob, player, partner, dt) {
    var result = {
      mode: 'idle',
      desiredSpeed: 0,
      targetYaw: mob.targetYaw || mob.yaw || 0,
      goalPos: null,
      lookTarget: null,
      canBreedNow: false
    };

    // 1. Breeding seek (highest priority when in love mode)
    if (partner && partner.alive && mob.loveTimer > 0 && partner.loveTimer > 0) {
      var bdx = partner.x - mob.x;
      var bdz = partner.z - mob.z;
      var bDist = Math.hypot(bdx, partner.y - mob.y, bdz);
      result.mode = 'breed';
      result.targetYaw = Math.hypot(bdx, bdz) > 0.12 ? Math.atan2(bdx, -bdz) : mob.yaw;
      result.desiredSpeed = (mob.speed || 2.0) * 1.15;
      result.goalPos = [partner.x, partner.y, partner.z];
      result.lookTarget = [partner.x, partner.y + getMobHitbox(partner).eyeHeight, partner.z];
      result.canBreedNow = bDist <= 2.2;
      return result;
    }

    // 2. Panic fleeing when hit (runs AWAY from attacker origin cleanly!)
    if ((mob.panicTimer || 0) > 0) {
      result.mode = 'flee';
      result.desiredSpeed = mob.fleeSpeed || (mob.speed || 2.0) * 1.85;
      mob.panicTurnTimer = (mob.panicTurnTimer || 0) - dt;
      if (mob.panicOrigin && mob.panicTurnTimer <= 0) {
        var fdx = mob.x - mob.panicOrigin[0];
        var fdz = mob.z - mob.panicOrigin[2];
        var awayYaw = Math.hypot(fdx, fdz) > 0.1 ? Math.atan2(fdx, -fdz) : (mob.targetYaw || 0);
        mob.targetYaw = wrapAngle(awayYaw + (Math.random() - 0.5) * 0.7);
        mob.panicTurnTimer = 0.55 + Math.random() * 0.45;
      } else if (mob.panicTurnTimer <= 0) {
        mob.targetYaw = wrapAngle((mob.targetYaw || mob.yaw || 0) + (Math.random() - 0.5) * 1.0);
        mob.panicTurnTimer = 0.55 + Math.random() * 0.45;
      }
      result.targetYaw = mob.targetYaw;
      return result;
    }

    // 3. Food tempting! Follow player holding wheat/carrot/seeds/etc.
    if (player && isPlayerTemptingMob(world, mob, player, 10.0)) {
      var px = player.x !== undefined ? player.x : (player.pos ? player.pos[0] : 0);
      var py = player.y !== undefined ? player.y : (player.pos ? player.pos[1] : 0);
      var pz = player.z !== undefined ? player.z : (player.pos ? player.pos[2] : 0);
      var tdx = px - mob.x;
      var tdz = pz - mob.z;
      var tDist = Math.hypot(tdx, tdz);
      result.mode = 'tempt';
      result.targetYaw = tDist > 0.18 ? Math.atan2(tdx, -tdz) : mob.yaw;
      result.desiredSpeed = tDist > 2.3 ? (mob.speed || 2.0) * 1.1 : 0;
      result.goalPos = tDist > 2.3 ? [px, py, pz] : null;
      result.lookTarget = [px, py + 1.5, pz];
      mob.grazeTimer = 0;
      return result;
    }

    // 4. Calm wandering & grazing
    mob.aiTimer = (mob.aiTimer || 0) - dt;
    if (mob.aiTimer <= 0) {
      if (Math.random() < 0.35 && mob.type !== 'villager') {
        mob.wanderMoving = false;
        mob.grazeTimer = 1.6 + Math.random() * 1.8;
        mob.aiTimer = mob.grazeTimer;
      } else {
        mob.wanderMoving = Math.random() < 0.68;
        mob.targetYaw = Math.random() * TWO_PI;
        mob.aiTimer = 2.0 + Math.random() * 2.8;
      }
    }

    if ((mob.grazeTimer || 0) > 0) {
      result.mode = 'graze';
      result.desiredSpeed = 0;
      // Authentic Java Edition: sheared sheep regrow wool after grazing on Grass (converts Grass -> Dirt)
      if (mob.type === 'sheep' && mob.sheared && world && typeof world.getBlock === 'function' && typeof world.setBlock === 'function') {
        var nextGraze = mob.grazeTimer - safeNum(dt, 0);
        if (nextGraze <= 0.15) {
          var gx = Math.floor(mob.x);
          var gy = Math.floor(mob.y - 0.1);
          var gz = Math.floor(mob.z);
          var B = getBlocks();
          if (world.getBlock(gx, gy, gz) === B.GRASS) {
            world.setBlock(gx, gy, gz, B.DIRT, 0);
            mob.sheared = false;
            result.regrewWool = true;
          }
        }
      }
    } else if (mob.wanderMoving) {
      result.mode = 'wander';
      result.desiredSpeed = (mob.speed || 2.0) * 0.72;
      result.targetYaw = mob.targetYaw;
    }

    // Curious glance at nearby player (< 6 blocks)
    if (player && !player.dead) {
      var nearX = player.x !== undefined ? player.x : (player.pos ? player.pos[0] : 0);
      var nearY = player.y !== undefined ? player.y : (player.pos ? player.pos[1] : 0);
      var nearZ = player.z !== undefined ? player.z : (player.pos ? player.pos[2] : 0);
      if (Math.hypot(nearX - mob.x, nearY - mob.y, nearZ - mob.z) <= 6.0) {
        result.lookTarget = [nearX, nearY + 1.55, nearZ];
      }
    }

    return result;
  }

  // =========================================================================
  // 4. Smooth Mob Visual Kinematics: Walk Sync, Head Tracking, Flash & Death
  // =========================================================================

  function updateMobAnimation(mob, dt, prevPos, lookTarget) {
    if (!mob) return { shouldEmitDeathPoof: false };
    var step = Math.max(0, safeNum(dt, 0));
    var hb = getMobHitbox(mob);

    // 1. Dying tip-over (smooth ease-out to 90 deg, red flash held, smoke poof ONLY at end)
    if (mob.dying || !mob.alive) {
      var dur = mob.deathDuration || (mob.isBoss ? DEATH_DURATION_BOSS : DEATH_DURATION_NORMAL);
      mob.deathTimer = (mob.deathTimer || 0) + step;
      var rawProg = clamp(mob.deathTimer / Math.max(0.05, dur), 0, 1);
      // Smooth ease-out curve for authentic Java corpse fall
      mob.deathProgress = Math.sin(rawProg * HALF_PI);
      mob.hurtFlash = 0.65;
      mob.walkAmp = Math.max(0, (mob.walkAmp || 0) - step * 8.0);
      var poofNow = rawProg >= 1.0 && !mob._deathPoofEmitted;
      if (poofNow) mob._deathPoofEmitted = true;
      return { shouldEmitDeathPoof: poofNow, deathFinished: rawProg >= 1.0 };
    }

    // 2. Red damage flash tied cleanly to the 0.50s Java hurtTime window
    if ((mob.hurtTimer || 0) > 0) {
      mob.hurtTimer = Math.max(0, mob.hurtTimer - step);
      mob.hurtFlash = clamp(mob.hurtTimer / MOB_INVULN_SEC, 0, 1);
    } else if ((mob.hurtFlash || 0) > 0) {
      mob.hurtFlash = Math.max(0, mob.hurtFlash - step * (1.0 / MOB_INVULN_SEC));
    }

    // 3. True ground-displacement-synced walk swing (no leg spasms against walls or midair!)
    if (mob.walkPhase === undefined) mob.walkPhase = 0;
    if (mob.walkAmp === undefined) mob.walkAmp = 0;
    var dx = prevPos ? (mob.x - prevPos[0]) : ((mob.vx || 0) * step);
    var dz = prevPos ? (mob.z - prevPos[2]) : ((mob.vz || 0) * step);
    var actualDisp = Math.hypot(dx, dz);
    var actualSpeed = step > 1e-5 ? (actualDisp / step) : 0;
    var refSpeed = Math.max(1.2, mob.speed || 2.5);

    if ((mob.onGround || mob.inWater) && !mob.sitting && actualDisp > 1e-4) {
      mob.walkPhase = (mob.walkPhase || 0) + actualDisp * hb.stride;
      var targetAmp = clamp(actualSpeed / refSpeed, 0, 1.0);
      mob.walkAmp = (mob.walkAmp || 0) + (targetAmp - (mob.walkAmp || 0)) * Math.min(1, step * 12.0);
    } else {
      mob.walkAmp = Math.max(0, (mob.walkAmp || 0) - step * 7.5);
    }

    // 4. Wing swing for slow-fall / flying creatures
    if (mob.slowFall) {
      mob.flapping = !mob.onGround && !mob.inWater && (mob.vy || 0) < -0.15;
      if (mob.flapping) {
        mob.wingPhase = (mob.wingPhase || 0) + step * 20.0;
        mob.flapAmp = Math.min(1.0, (mob.flapAmp || 0) + step * 10.0);
      } else {
        mob.flapAmp = Math.max(0.0, (mob.flapAmp || 0) - step * 7.0);
      }
    }

    // 5. Independent Java-style Head Tracking + Body Yaw Follow (models.js reads bodyYaw, headYaw, headPitch)
    if (mob.bodyYaw === undefined) mob.bodyYaw = mob.yaw || 0;
    if (mob.headYaw === undefined) mob.headYaw = mob.yaw || 0;

    var desiredHeadYaw = mob.yaw || 0;
    var desiredHeadPitch = (mob.grazeTimer || 0) > 0 ? -0.55 : 0;

    if (lookTarget) {
      var lx = (Array.isArray(lookTarget) ? lookTarget[0] : lookTarget.x) - mob.x;
      var ly = (Array.isArray(lookTarget) ? lookTarget[1] : lookTarget.y) - (mob.y + hb.eyeHeight);
      var lz = (Array.isArray(lookTarget) ? lookTarget[2] : lookTarget.z) - mob.z;
      var lh = Math.hypot(lx, lz);
      if (lh > 0.22) {
        desiredHeadYaw = Math.atan2(lx, -lz);
        desiredHeadPitch = clamp(Math.atan2(ly, lh), -0.78, 0.78);
      }
    }

    mob.headYaw = stepAngle(mob.headYaw, desiredHeadYaw, step * 7.5);
    mob.headPitch = (mob.headPitch || 0) + (desiredHeadPitch - (mob.headPitch || 0)) * Math.min(1, step * 8.0);

    // Body aligns smoothly toward movement yaw when moving, or lags head within +/-75 deg when idle
    if (actualSpeed > 0.25) {
      mob.bodyYaw = stepAngle(mob.bodyYaw, mob.yaw || 0, step * 8.0);
    } else {
      var headDelta = wrapAngle(mob.headYaw - mob.bodyYaw);
      if (Math.abs(headDelta) > MAX_HEAD_DELTA) {
        mob.bodyYaw = wrapAngle(mob.headYaw - (headDelta > 0 ? MAX_HEAD_DELTA : -MAX_HEAD_DELTA));
      } else {
        mob.bodyYaw = stepAngle(mob.bodyYaw, mob.headYaw, step * 1.4);
      }
    }

    return { shouldEmitDeathPoof: false, deathFinished: false };
  }

  // =========================================================================
  // 5. Crisp Player Combat: Raycast Hit Reg, Cooldown, Crits, I-Frames, Shield, Bow/Arrows, Loot/XP
  // =========================================================================

  function getPlayerReach(player) {
    return (player && player.gameMode === 'creative') ? CREATIVE_REACH : SURVIVAL_REACH;
  }

  function raycastMobAccurate(world, mobs, origin, dir, maxDist, pad) {
    if (!mobs || !mobs.length || !origin || !dir) return null;
    var ox = Array.isArray(origin) ? origin[0] : origin.x;
    var oy = Array.isArray(origin) ? origin[1] : origin.y;
    var oz = Array.isArray(origin) ? origin[2] : origin.z;
    var dx = Array.isArray(dir) ? dir[0] : dir.x;
    var dy = Array.isArray(dir) ? dir[1] : dir.y;
    var dz = Array.isArray(dir) ? dir[2] : dir.z;
    var len = Math.hypot(dx, dy, dz);
    if (len < 1e-8) return null;
    dx /= len; dy /= len; dz /= len;

    var reach = safeNum(maxDist, SURVIVAL_REACH);
    // Block occlusion ceiling: cannot punch mobs through solid blocks!
    var blockDist = world ? raycastBlockDistance(world, [ox, oy, oz], [dx, dy, dz], reach) : reach;
    var bestDist = Math.min(reach, blockDist);
    var p = safeNum(pad, HITBOX_PICK_PAD);
    var bestMob = null;
    var bestHeadshot = false;

    for (var i = 0; i < mobs.length; i++) {
      var m = mobs[i];
      if (!m || !m.alive || m.dying) continue;
      var hb = getMobHitbox(m);
      var hw = (typeof m.hw === 'number' ? Math.max(m.hw, hb.hw * 0.85) : hb.hw) + p;
      var h = typeof m.h === 'number' ? Math.max(m.h, hb.h * 0.9) : hb.h;

      var minX = m.x - hw, maxX = m.x + hw;
      var minY = m.y - 0.02, maxY = m.y + h + p * 0.5;
      var minZ = m.z - hw, maxZ = m.z + hw;

      var tmin = 0, tmax = bestDist;
      if (Math.abs(dx) < 1e-8) { if (ox < minX || ox > maxX) continue; }
      else {
        var invX = 1 / dx, tx1 = (minX - ox) * invX, tx2 = (maxX - ox) * invX;
        if (tx1 > tx2) { var tTmpX = tx1; tx1 = tx2; tx2 = tTmpX; }
        if (tx1 > tmin) tmin = tx1;
        if (tx2 < tmax) tmax = tx2;
        if (tmin > tmax) continue;
      }
      if (Math.abs(dy) < 1e-8) { if (oy < minY || oy > maxY) continue; }
      else {
        var invY = 1 / dy, ty1 = (minY - oy) * invY, ty2 = (maxY - oy) * invY;
        if (ty1 > ty2) { var tTmpY = ty1; ty1 = ty2; ty2 = tTmpY; }
        if (ty1 > tmin) tmin = ty1;
        if (ty2 < tmax) tmax = ty2;
        if (tmin > tmax) continue;
      }
      if (Math.abs(dz) < 1e-8) { if (oz < minZ || oz > maxZ) continue; }
      else {
        var invZ = 1 / dz, tz1 = (minZ - oz) * invZ, tz2 = (maxZ - oz) * invZ;
        if (tz1 > tz2) { var tTmpZ = tz1; tz1 = tz2; tz2 = tTmpZ; }
        if (tz1 > tmin) tmin = tz1;
        if (tz2 < tmax) tmax = tz2;
        if (tmin > tmax) continue;
      }

      if (tmin >= 0 && tmin < bestDist) {
        bestDist = tmin;
        bestMob = m;
        var hitY = oy + dy * tmin;
        bestHeadshot = hitY >= m.y + h * 0.72;
      }
    }

    if (!bestMob) return null;
    return {
      mob: bestMob,
      dist: bestDist,
      hitPos: [ox + dx * bestDist, oy + dy * bestDist, oz + dz * bestDist],
      isHeadshot: bestHeadshot
    };
  }

  function checkCriticalHit(player, chargeProgress) {
    if (!player) return false;
    var charge = safeNum(chargeProgress, 1.0);
    if (charge < 0.90) return false;
    if (player.onGround) return false;
    if (player.inWater || player.inLava) return false;
    if (player.onLadder) return false;
    if (player.flying || player.gliding) return false;
    if (player.ridingBoat || player.ridingMinecart) return false;
    return safeNum(player.vy, 0) < -0.05;
  }

  // Authentic Java 10-tick (0.50s) i-frame gate with stronger-hit damage-override delta
  function applyMobDamageWithIFrames(mob, incomingDmg, knockVec, opts) {
    if (!mob || !mob.alive || incomingDmg <= 0) {
      return { applied: false, reason: 'invalid', damageDealt: 0, killed: false, knockbackApplied: false };
    }
    var o = opts || {};
    var bypassIFrames = !!o.bypassIFrames;
    var hurtCd = mob.hurtCooldown || 0;
    var effectiveDmg = incomingDmg;
    var isOverride = false;

    if (!bypassIFrames && hurtCd > 0) {
      var prevDmg = mob.lastDamageTaken || 0;
      if (incomingDmg > prevDmg + 1e-4) {
        effectiveDmg = incomingDmg - prevDmg;
        mob.lastDamageTaken = incomingDmg;
        isOverride = true;
      } else {
        return { applied: false, reason: 'invulnerable', damageDealt: 0, killed: false, knockbackApplied: false };
      }
    } else {
      mob.hurtCooldown = MOB_INVULN_SEC;
      mob.hurtTimer = MOB_INVULN_SEC;
      mob.hurtFlash = 1.0;
      mob.lastDamageTaken = incomingDmg;
    }

    mob.hp = Math.max(0, (mob.hp || 0) - effectiveDmg);

    // Apply knockback arc ONLY on fresh hits (never double-knockback on i-frame override)
    var knockbackApplied = false;
    var kbScale = clamp(1.0 - (mob.knockbackResist || 0), 0, 1);
    if (!isOverride && knockVec && kbScale > 0) {
      var kx = Array.isArray(knockVec) ? knockVec[0] : (knockVec.x || 0);
      var ky = Array.isArray(knockVec) ? knockVec[1] : (knockVec.y || 0);
      var kz = Array.isArray(knockVec) ? knockVec[2] : (knockVec.z || 0);
      var kMag = Math.hypot(kx, kz);
      if (kMag > 1e-4) {
        // Preserve full knockback magnitude (sprint + Knockback enchant) instead of normalizing it away!
        var baseMul = o.rawVelocity ? 1.0 : 5.8;
        mob.vx = (mob.vx || 0) * 0.5 + kx * baseMul * kbScale;
        mob.vz = (mob.vz || 0) * 0.5 + kz * baseMul * kbScale;
        var upVel = o.rawVelocity ? ky : Math.max(4.6 * kbScale, ky * 11.0 * kbScale);
        mob.vy = Math.max(mob.vy || 0, Math.min(8.5, upVel));
        mob.onGround = false;
        mob.grounded = false;
        knockbackApplied = true;
      }
    }

    // Fire Aspect ignition
    if (o.fireAspectLevel > 0 && !mob.fireImmune) {
      mob.fireTimer = Math.max(mob.fireTimer || 0, o.fireAspectLevel * 4.0);
      mob.fireTicks = Math.max(mob.fireTicks || 0, mob.fireTimer);
    }

    // Passive flee direction away from attacker
    if (mob.passive && !mob.neutral && !isOverride) {
      mob.panicTimer = 4.5;
      if (o.attackerPos) {
        mob.panicOrigin = [o.attackerPos[0], o.attackerPos[1], o.attackerPos[2]];
      } else if (knockVec) {
        mob.panicOrigin = [mob.x - (knockVec[0] || 0) * 4, mob.y, mob.z - (knockVec[2] || 0) * 4];
      }
      mob.panicTurnTimer = 0;
    }

    var killed = mob.hp <= 0;
    if (killed) {
      mob.hp = 0;
      mob.alive = false;
      mob.dying = true;
      mob.deathTimer = 0.001;
      mob.deathDuration = mob.isBoss ? DEATH_DURATION_BOSS : DEATH_DURATION_NORMAL;
      mob.deathProgress = 0;
      mob._deathPoofEmitted = false;
      mob.hurtFlash = 1.0;
    }

    return {
      applied: true,
      isOverride: isOverride,
      damageDealt: Math.round(effectiveDmg * 100) / 100,
      killed: killed,
      knockbackApplied: knockbackApplied
    };
  }

  // Full Player Melee Attack Resolution (checks i-frames BEFORE resetting cooldown / spawning crit/sweep!)
  function resolvePlayerMeleeAttack(params) {
    var p = params || {};
    var player = p.player;
    var mob = p.target;
    if (!player || !mob || !mob.alive) {
      return { hit: false, reason: 'no_target' };
    }

    var charge = clamp(safeNum(p.charge, 1.0), 0, 1);
    var chargeMult = 0.2 + charge * charge * 0.8;
    var baseDmg = Math.max(1.0, safeNum(p.baseDamage, 1.0));
    var sharpLvl = Math.max(0, safeNum(p.sharpnessLevel, 0));
    var strLvl = Math.max(0, safeNum(p.strengthLevel, 0));
    var kbLvl = Math.max(0, safeNum(p.knockbackLevel, 0));
    var fireAspectLvl = Math.max(0, safeNum(p.fireAspectLevel, 0));

    var dmg = (baseDmg + strLvl * 3.0) * chargeMult;
    if (sharpLvl > 0) dmg += 0.5 * sharpLvl + 0.5;

    var isCrit = checkCriticalHit(player, charge);
    if (isCrit) dmg *= 1.5;
    dmg = Math.round(dmg * 100) / 100;

    var sprintKb = !!(player.sprinting && charge >= 0.90);
    var fwd = p.forward || [Math.sin(safeNum(player.yaw, 0)), 0, -Math.cos(safeNum(player.yaw, 0))];
    var fLen = Math.hypot(fwd[0], fwd[2]) || 1.0;
    var fx = fwd[0] / fLen;
    var fz = fwd[2] / fLen;

    var kbMag = (1.0 + kbLvl * 0.65 + (sprintKb ? 0.75 : 0)) * (0.4 + 0.6 * charge);
    var kbVec = [fx * kbMag, sprintKb ? 0.45 : 0.38, fz * kbMag];

    var dmgRes = applyMobDamageWithIFrames(mob, dmg, kbVec, {
      fireAspectLevel: fireAspectLvl,
      attackerPos: [safeNum(player.x, 0), safeNum(player.y, 0), safeNum(player.z, 0)]
    });

    if (!dmgRes.applied) {
      return {
        hit: false,
        reason: dmgRes.reason,
        damage: 0,
        isCrit: false,
        knockback: null,
        killed: false,
        shouldResetCooldown: false,
        shouldEmitCritParticles: false
      };
    }

    if (sprintKb) player.sprinting = false;

    return {
      hit: true,
      damage: dmgRes.damageDealt,
      isCrit: isCrit && !dmgRes.isOverride,
      sprintKnockback: sprintKb,
      knockback: kbVec,
      killed: dmgRes.killed,
      shouldResetCooldown: true,
      shouldEmitCritParticles: isCrit && !dmgRes.isOverride
    };
  }

  // Player Incoming Damage + Accurate Frontal Shield Blocking + I-Frames
  function resolvePlayerIncomingDamage(params) {
    var p = params || {};
    var player = p.player;
    var rawDmg = Math.max(0, safeNum(p.damage, 0));
    var source = String(p.source || 'mob').toLowerCase();
    if (!player || player.dead || player.gameMode === 'creative' || rawDmg <= 0) {
      return { applied: false, blocked: false, damageTaken: 0, reason: 'immune' };
    }

    // Player 0.50s (10-tick) i-frames prevent 1-frame insta-melting
    var bypassInvuln = (source === 'void' || source === 'starve' || source === 'wither' || source === 'magic');
    if (!bypassInvuln && (player.invulnTimer || 0) > 0) {
      return { applied: false, blocked: false, damageTaken: 0, reason: 'invulnerable' };
    }

    var yaw = safeNum(player.yaw, 0);
    var fwdX = Math.sin(yaw);
    var fwdZ = -Math.cos(yaw);
    var rightX = Math.cos(yaw);
    var rightZ = Math.sin(yaw);

    // Direction vector from player -> attacker
    var toAttX = 0, toAttZ = 0, hasDir = false;
    if (p.attackerPos) {
      var ax = Array.isArray(p.attackerPos) ? p.attackerPos[0] : p.attackerPos.x;
      var az = Array.isArray(p.attackerPos) ? p.attackerPos[2] : p.attackerPos.z;
      toAttX = safeNum(ax, 0) - safeNum(player.x, 0);
      toAttZ = safeNum(az, 0) - safeNum(player.z, 0);
      hasDir = Math.hypot(toAttX, toAttZ) > 1e-4;
    } else if (p.knockback && p.knockback.length >= 3) {
      toAttX = -safeNum(p.knockback[0], 0);
      toAttZ = -safeNum(p.knockback[2], 0);
      hasDir = Math.hypot(toAttX, toAttZ) > 1e-4;
    }

    var dotFront = 1.0;
    var sideDot = 0.0;
    if (hasDir) {
      var len = Math.hypot(toAttX, toAttZ);
      toAttX /= len;
      toAttZ /= len;
      dotFront = toAttX * fwdX + toAttZ * fwdZ;
      sideDot = toAttX * rightX + toAttZ * rightZ;
    }

    var blockable = !UNBLOCKABLE_SOURCES[source];
    var isFrontal = dotFront >= 0.0; // Strict 180-deg frontal shield arc
    var shieldDisabled = (player.shieldDisabledTimer || 0) > 0;

    if (player.isBlocking && !shieldDisabled && blockable && isFrontal) {
      var isAxe = !!(p.isAxe || source === 'axe' || source === 'vindicator');
      var durabilityCost = rawDmg >= 3.0 ? (Math.floor(rawDmg) + 1) : 1;
      if (isAxe) {
        player.shieldDisabledTimer = 5.0;
        player.isBlocking = false;
      }
      player.lastHitBlocked = true;
      player.invulnTimer = 0.25;
      player.hurtFlash = 0.15;

      var attackerKb = null;
      if (source !== 'arrow' && source !== 'explosion' && !p.isArrow) {
        var kx = hasDir ? toAttX : fwdX;
        var kz = hasDir ? toAttZ : fwdZ;
        attackerKb = [kx * 5.2, 3.6, kz * 5.2];
      }

      return {
        applied: true,
        blocked: true,
        frontal: true,
        damageTaken: 0,
        durabilityCost: durabilityCost,
        shieldDisabled: isAxe,
        reflectArrow: !!(p.isArrow || source === 'arrow'),
        attackerKnockback: attackerKb,
        feedback: {
          sound: isAxe ? 'shield_break' : 'shield_block',
          cameraKick: 0.22,
          blockSpark: true
        }
      };
    }

    // Unblocked hit: apply i-frames, knockback & directional tilt
    player.lastHitBlocked = false;
    player.invulnTimer = PLAYER_INVULN_SEC;
    player.hurtFlash = 1.0;
    var tiltSign = hasDir && Math.abs(sideDot) > 0.05 ? (sideDot > 0 ? -1 : 1) : 1;

    return {
      applied: true,
      blocked: false,
      frontal: isFrontal,
      damageTaken: rawDmg,
      durabilityCost: 0,
      shieldDisabled: false,
      reflectArrow: false,
      attackerKnockback: null,
      tiltSign: tiltSign,
      feedback: {
        sound: 'hurt',
        cameraKick: 1.0,
        blockSpark: false
      }
    };
  }

  // Unified Bow Shot Computation (Java 1.0s draw, non-linear power curve, full-draw crit arrow)
  function computeBowShot(drawTimeSec, powerEnchantLevel, infinityEnchant) {
    var f = clamp(safeNum(drawTimeSec, 0) / 1.0, 0, 1);
    if (f < 0.1) return { fired: false, charge: f, power: 0, speed: 0, damage: 0, isCrit: false };

    var power = clamp((f * f + f * 2.0) / 3.0, 0, 1);
    var isCrit = f >= 0.99;
    var speed = 10.0 + 42.0 * power; // up to 52 blocks/s at full draw
    var baseDmg = 2.0 + 7.0 * power;
    var pLvl = Math.max(0, Math.floor(safeNum(powerEnchantLevel, 0)));
    if (pLvl > 0) baseDmg = baseDmg * (1.0 + 0.25 * (pLvl + 1));
    if (isCrit) baseDmg += 2.0;

    return {
      fired: true,
      charge: f,
      power: power,
      speed: Math.round(speed * 100) / 100,
      damage: Math.round(baseDmg * 10) / 10,
      isCrit: isCrit,
      critTrail: isCrit,
      pickupable: !infinityEnchant
    };
  }

  // Realistic Sub-Stepped Arrow Ballistics, Surface Sticking, Unsticking & Player Pickup
  function stepArrowPhysics(arrow, dt, world, mobs, player, hooks) {
    if (!arrow || !arrow.alive) return { removed: true };
    var h = hooks || {};
    var step = Math.max(0, safeNum(dt, 0));
    arrow.age = (arrow.age || 0) + step;
    if (arrow.age >= (arrow.maxAge || 60.0) || arrow.y < -16) {
      arrow.alive = false;
      return { removed: true, reason: 'expired' };
    }
    if ((arrow.shakeTimer || 0) > 0) {
      arrow.shakeTimer = Math.max(0, arrow.shakeTimer - step);
    }

    var isPlayerArrow = arrow.owner === 'player' || !!arrow.fromPlayer;
    var pickupable = arrow.pickupable !== undefined ? !!arrow.pickupable : isPlayerArrow;

    // Stuck arrow: check if supporting block was broken (unstick & fall) OR player pickup
    if (arrow.stuck) {
      if (arrow.stuckBlock && world && !isSolidForRay(world, arrow.stuckBlock[0], arrow.stuckBlock[1], arrow.stuckBlock[2])) {
        arrow.stuck = false;
        arrow.stuckBlock = null;
        arrow.vx = 0; arrow.vy = -0.5; arrow.vz = 0;
      } else if (pickupable && player && !player.dead && arrow.age >= 0.2) {
        var px = player.x !== undefined ? player.x : (player.pos ? player.pos[0] : 0);
        var py = (player.y !== undefined ? player.y : (player.pos ? player.pos[1] : 0)) + 0.85;
        var pz = player.z !== undefined ? player.z : (player.pos ? player.pos[2] : 0);
        if (Math.hypot(px - arrow.x, py - arrow.y, pz - arrow.z) <= 1.35) {
          var picked = false;
          if (player.gameMode === 'creative') {
            picked = true;
          } else if (typeof h.onPickup === 'function') {
            picked = !!h.onPickup(arrow, player);
          } else if (player.inventory && typeof player.inventory.addItem === 'function') {
            var leftover = player.inventory.addItem(getItems().ARROW || 137, 1);
            picked = (leftover === 0 || leftover === undefined);
          }
          if (picked) {
            arrow.alive = false;
            return { removed: true, pickedUp: true };
          }
        }
      }
      return { removed: false, stuck: true };
    }

    // In-flight ballistics: aerodynamic / water drag + realistic gravity
    var inWater = isWaterAt(world, arrow.x, arrow.y, arrow.z);
    var drag = Math.exp(-(inWater ? ARROW_WATER_DRAG : ARROW_AIR_DRAG) * step);
    arrow.vx *= drag;
    arrow.vy = arrow.vy * drag - ARROW_GRAVITY * step;
    arrow.vz *= drag;

    var mx = arrow.vx * step;
    var my = arrow.vy * step;
    var mz = arrow.vz * step;
    var moveDist = Math.hypot(mx, my, mz);
    var subSteps = Math.max(1, Math.min(20, Math.ceil(moveDist / 0.2)));
    var sx = mx / subSteps;
    var sy = my / subSteps;
    var sz = mz / subSteps;

    for (var s = 0; s < subSteps; s++) {
      var nx = arrow.x + sx;
      var ny = arrow.y + sy;
      var nz = arrow.z + sz;

      // 1. Check solid block collision first -> stick precisely on face
      var bx = Math.floor(nx), by = Math.floor(ny), bz = Math.floor(nz);
      var bh = getBlockCollisionHeight(world, bx, by, bz);
      if (bh > 0 && ny <= by + bh) {
        arrow.stuck = true;
        arrow.stuckBlock = [bx, by, bz];
        arrow.shakeTimer = 0.35;
        arrow.maxAge = Math.max(arrow.maxAge || 60.0, arrow.age + 60.0);
        // Preserve orientation vector for rendering while stopping motion
        arrow.stuckYaw = Math.atan2(arrow.vx, -arrow.vz);
        arrow.stuckPitch = Math.atan2(arrow.vy, Math.hypot(arrow.vx, arrow.vz) || 0.001);
        arrow.vx = 0; arrow.vy = 0; arrow.vz = 0;
        if (typeof h.onStick === 'function') h.onStick(arrow, [bx, by, bz]);
        return { removed: false, stuck: true, justStuck: true };
      }

      // 2. Check mob hits
      if (mobs && mobs.length) {
        for (var mIdx = 0; mIdx < mobs.length; mIdx++) {
          var m = mobs[mIdx];
          if (!m || !m.alive || m.dying) continue;
          if (!isPlayerArrow && m.id === arrow.shooterId) continue;
          var hb = getMobHitbox(m);
          var mhw = (typeof m.hw === 'number' ? m.hw : hb.hw) + 0.12;
          var mh = typeof m.h === 'number' ? m.h : hb.h;
          if (Math.abs(nx - m.x) <= mhw && Math.abs(nz - m.z) <= mhw && ny >= m.y - 0.05 && ny <= m.y + mh + 0.08) {
            if (m.type === 'enderman' && typeof h.onEndermanDodge === 'function' && h.onEndermanDodge(m, arrow)) {
              continue;
            }
            var hLen = Math.hypot(arrow.vx, arrow.vz) || 1;
            var kbVec = [(arrow.vx / hLen) * 0.85, 0.35, (arrow.vz / hLen) * 0.85];
            var hitRes = applyMobDamageWithIFrames(m, arrow.damage || 4, kbVec, {
              attackerPos: [arrow.x - arrow.vx * 0.1, arrow.y, arrow.z - arrow.vz * 0.1]
            });
            arrow.alive = false;
            if (typeof h.onHitMob === 'function') h.onHitMob(arrow, m, hitRes);
            return { removed: true, hitMob: m, hitResult: hitRes };
          }
        }
      }

      // 3. Check player hit (hostile arrows)
      if (!isPlayerArrow && player && !player.dead && player.gameMode !== 'creative') {
        var ppx = player.x !== undefined ? player.x : (player.pos ? player.pos[0] : 0);
        var ppy = player.y !== undefined ? player.y : (player.pos ? player.pos[1] : 0);
        var ppz = player.z !== undefined ? player.z : (player.pos ? player.pos[2] : 0);
        if (Math.abs(nx - ppx) <= 0.42 && Math.abs(nz - ppz) <= 0.42 && ny >= ppy && ny <= ppy + 1.82) {
          var pSpd = Math.hypot(arrow.vx, arrow.vz) || 1;
          var pRes = resolvePlayerIncomingDamage({
            player: player,
            damage: arrow.damage || 3,
            source: 'arrow',
            isArrow: true,
            attackerPos: [arrow.x - arrow.vx * 0.25, arrow.y, arrow.z - arrow.vz * 0.25],
            knockback: [(arrow.vx / pSpd) * 5.0, 3.2, (arrow.vz / pSpd) * 5.0]
          });
          if (pRes.blocked && pRes.reflectArrow) {
            arrow.vx = -arrow.vx * 0.4;
            arrow.vy = Math.abs(arrow.vy) * 0.35 + 2.5;
            arrow.vz = -arrow.vz * 0.4;
            arrow.owner = 'player';
            arrow.fromPlayer = true;
            arrow.pickupable = false;
            if (typeof h.onBlockArrow === 'function') h.onBlockArrow(arrow, player, pRes);
            return { removed: false, reflected: true, playerResult: pRes };
          }
          arrow.alive = false;
          if (typeof h.onHitPlayer === 'function') h.onHitPlayer(arrow, player, pRes);
          return { removed: true, hitPlayer: true, playerResult: pRes };
        }
      }

      arrow.x = nx;
      arrow.y = ny;
      arrow.z = nz;
    }

    return { removed: false, stuck: false, inWater: inWater };
  }

  // =========================================================================
  // 6. Accurate Java Edition Mob Loot & XP Tables (with Baby=0 & Looting)
  // =========================================================================

  var XP_SPLIT_VALUES = [2477, 1237, 617, 307, 149, 73, 37, 17, 7, 3, 1];

  function splitXpOrbs(totalXp) {
    var rem = Math.max(0, Math.floor(safeNum(totalXp, 0)));
    var out = [];
    while (rem > 0) {
      var pick = 1;
      for (var i = 0; i < XP_SPLIT_VALUES.length; i++) {
        if (rem >= XP_SPLIT_VALUES[i]) { pick = XP_SPLIT_VALUES[i]; break; }
      }
      out.push(pick);
      rem -= pick;
    }
    return out;
  }

  function computeMobXP(mob, opts) {
    if (!mob) return 0;
    var o = opts || {};
    var rng = o.rng;
    var type = String(mob.type || '').toLowerCase();

    // Baby passive animals drop 0 XP in Java Edition!
    if (mob.passive && mob.isBaby) return 0;

    switch (type) {
      case 'pig':
      case 'cow':
      case 'sheep':
      case 'chicken':
      case 'wolf':
      case 'horse':
      case 'rabbit':
      case 'squid':
        return randInt(1, 3, rng);
      case 'villager':
      case 'iron_golem':
        return 0;
      case 'zombie':
      case 'skeleton':
      case 'spider':
      case 'creeper':
      case 'enderman':
      case 'witch':
      case 'ghast':
      case 'zombified_piglin':
      case 'wither_skeleton':
        return 5;
      case 'baby_zombie':
      case 'chicken_jockey':
        return 12;
      case 'blaze':
        return 10;
      case 'slime':
      case 'magma_cube': {
        var sz = clamp(typeof mob.size === 'number' ? Math.round(mob.size) : 2, 1, 3);
        return sz === 3 ? 4 : (sz === 2 ? 2 : 1);
      }
      case 'wither':
        return 50;
      case 'warden':
        return 5;
      case 'ender_dragon':
        return 500;
      default:
        return mob.passive ? randInt(1, 3, rng) : 5;
    }
  }

  function computeMobLoot(mob, opts) {
    if (!mob) return [];
    var o = opts || {};
    var rng = typeof o.rng === 'function' ? o.rng : Math.random;
    var looting = Math.max(0, Math.floor(safeNum(o.lootingLevel, 0)));
    var killedByPlayer = o.fromPlayer !== false;
    var cooked = !!((mob.fireTimer || 0) > 0 || (mob.fireTicks || 0) > 0 || o.cooked);
    var type = String(mob.type || '').toLowerCase();
    var I = getItems();
    var B = getBlocks();
    var drops = [];

    // Baby passive animals drop NO loot in Java Edition
    if (mob.passive && mob.isBaby) return drops;

    function push(id, count) {
      if (id && count > 0) drops.push({ id: id, count: count });
    }

    switch (type) {
      case 'pig':
        push(cooked ? I.COOKED_PORK : I.RAW_PORK, randInt(1, 3 + looting, rng));
        break;
      case 'cow':
        push(cooked ? I.COOKED_BEEF : I.RAW_BEEF, randInt(1, 3 + looting, rng));
        push(I.LEATHER, randInt(0, 2 + looting, rng));
        break;
      case 'sheep':
        if (!mob.sheared) push(getSheepWoolId(mob), 1);
        push(cooked ? I.COOKED_MUTTON : I.RAW_MUTTON, randInt(1, 2 + looting, rng));
        break;
      case 'chicken':
        push(cooked ? I.COOKED_CHICKEN : I.RAW_CHICKEN, 1);
        push(I.FEATHER, randInt(0, 2 + looting, rng));
        break;
      case 'horse':
        push(I.LEATHER, randInt(0, 2 + looting, rng));
        break;
      case 'rabbit':
        push(cooked ? I.COOKED_RABBIT : I.RAW_RABBIT, randInt(0, 1 + looting, rng));
        break;
      case 'squid':
        push(I.INK_SAC, randInt(1, 3 + looting, rng));
        break;
      case 'iron_golem':
        push(I.IRON_INGOT, randInt(3, 5, rng));
        break;
      case 'zombie':
      case 'baby_zombie':
      case 'chicken_jockey':
        push(I.ROTTEN_FLESH, randInt(0, 2 + looting, rng));
        if (killedByPlayer && rng() < 0.025 + looting * 0.01) {
          push(rng() < 0.5 ? I.IRON_INGOT : I.CARROT, 1);
        }
        break;
      case 'skeleton':
        push(I.BONE, randInt(0, 2 + looting, rng));
        push(I.ARROW, randInt(0, 2 + looting, rng));
        break;
      case 'spider':
        push(I.STRING, randInt(0, 2 + looting, rng));
        if (killedByPlayer && rng() < (1 / 3) + looting * 0.12) {
          push(I.SPIDER_EYE, 1);
        }
        break;
      case 'creeper':
        push(I.GUNPOWDER, randInt(0, 2 + looting, rng));
        if (o.killerType === 'skeleton' || o.killedBy === 'skeleton') {
          var discs = [I.DISC_CAT, I.DISC_BLOCKS, I.DISC_CHIRP, I.DISC_MALL, I.DISC_PIGSTEP, I.DISC_MELLOHI].filter(Boolean);
          if (discs.length > 0) push(discs[Math.floor(rng() * discs.length)], 1);
        }
        break;
      case 'enderman':
        if (rng() < 0.5 + looting * 0.15) push(I.ENDER_PEARL, randInt(1, 1 + looting, rng));
        break;
      case 'slime':
        if ((mob.size || 1) <= 1) push(I.SLIMEBALL, randInt(0, 2 + looting, rng));
        break;
      case 'magma_cube':
        if ((mob.size || 1) <= 1) push(I.MAGMA_CREAM, randInt(0, 1 + looting, rng));
        break;
      case 'blaze':
        if (killedByPlayer && rng() < 0.5 + looting * 0.15) push(I.BLAZE_ROD, randInt(1, 1 + looting, rng));
        break;
      case 'ghast':
        push(I.GHAST_TEAR, randInt(0, 1 + looting, rng));
        push(I.GUNPOWDER, randInt(0, 2 + looting, rng));
        break;
      case 'zombified_piglin':
        push(I.ROTTEN_FLESH, randInt(0, 1 + looting, rng));
        if (rng() < 0.45 + looting * 0.1) push(I.GOLD_INGOT, 1);
        break;
      case 'wither_skeleton':
        push(I.COAL, randInt(0, 1 + looting, rng));
        push(I.BONE, randInt(0, 2 + looting, rng));
        if (killedByPlayer && rng() < 0.025 + looting * 0.01) push(I.WITHER_SKELETON_SKULL, 1);
        break;
      case 'witch':
        push(rng() < 0.5 ? I.REDSTONE : I.GUNPOWDER, randInt(0, 2 + looting, rng));
        if (rng() < 0.35) push(I.SPIDER_EYE, 1);
        break;
      case 'wither':
        push(I.NETHER_STAR, 1);
        break;
      case 'warden':
        push(B.SCULK_CATALYST, 1);
        break;
      default:
        break;
    }
    return drops;
  }

  // =========================================================================
  // 7. Authentic Java Edition Mob Right-Click Interactions & Wolf Companion AI
  // =========================================================================

  function getBreedFoodIds(mobType) {
    var I = getItems();
    switch (String(mobType || '').toLowerCase()) {
      case 'cow':
      case 'sheep':
        return [I.WHEAT_ITEM].filter(Boolean);
      case 'pig':
        return [I.CARROT, I.GOLDEN_CARROT, I.POTATO, I.BEETROOT].filter(Boolean);
      case 'chicken':
        return [I.WHEAT_SEEDS].filter(Boolean);
      case 'rabbit':
        return [I.CARROT, I.GOLDEN_CARROT].filter(Boolean);
      case 'wolf':
        return [
          I.RAW_PORK, I.COOKED_PORK, I.RAW_BEEF, I.COOKED_BEEF,
          I.RAW_CHICKEN, I.COOKED_CHICKEN, I.RAW_MUTTON, I.COOKED_MUTTON,
          I.RAW_RABBIT, I.COOKED_RABBIT, I.ROTTEN_FLESH
        ].filter(Boolean);
      default:
        return [];
    }
  }

  function resolveMobInteraction(mob, player, heldSlotOrId, ctx) {
    if (!mob || mob.alive === false || mob.dead) return null;
    var o = ctx || {};
    var rng = typeof o.rng === 'function' ? o.rng : Math.random;
    var I = getItems();
    var B = getBlocks();
    var heldSlot = (heldSlotOrId && typeof heldSlotOrId === 'object') ? heldSlotOrId : null;
    var itemId = heldSlot ? (heldSlot.id || 0) : (heldSlotOrId || 0);
    var itemInfo = (itemId && MC.Registry && typeof MC.Registry.getItemInfo === 'function')
      ? MC.Registry.getItemInfo(itemId)
      : null;

    // 1. Name Tag (renamed) on any mob
    if (itemId === (I.NAME_TAG || 333) && heldSlot && heldSlot.customName && String(heldSlot.customName).trim()) {
      mob.customName = String(heldSlot.customName).trim().slice(0, 28);
      return { ok: true, action: 'nameMob', consumed: true, mob: mob, customName: mob.customName };
    }

    // 2. Milk Cow with Empty Bucket -> MILK_BUCKET
    if (mob.type === 'cow' && !mob.isBaby && itemId === (I.BUCKET || 139)) {
      return {
        ok: true,
        action: 'milkCow',
        consumed: false,
        replaceWith: I.MILK_BUCKET || 319,
        mob: mob,
        sound: 'milk'
      };
    }

    // 3. Shear Sheep with Shears -> drops 1..3 color-matched wool without hurting sheep
    if (mob.type === 'sheep' && !mob.sheared && !mob.isBaby) {
      var isShears = (MC.BlockPhysics && typeof MC.BlockPhysics.isShearsItem === 'function')
        ? MC.BlockPhysics.isShearsItem(itemId)
        : !!(I.SHEARS && itemId === I.SHEARS);
      if (isShears) {
        var woolId = getSheepWoolId(mob);
        var woolCount = 1 + Math.floor(rng() * 3);
        mob.sheared = true;
        if (o.entities && typeof o.entities.spawnDrop === 'function') {
          o.entities.spawnDrop(mob.x, mob.y + 0.8, mob.z, woolId, woolCount);
        } else if (typeof o.spawnDrop === 'function') {
          o.spawnDrop(mob.x, mob.y + 0.8, mob.z, woolId, woolCount);
        }
        return {
          ok: true,
          action: 'shearSheep',
          consumed: false,
          consumeDurability: 1,
          woolId: woolId,
          woolCount: woolCount,
          mob: mob,
          sound: 'shear'
        };
      }
    }

    // 4. Dye Sheep wool
    if (mob.type === 'sheep' && itemInfo && itemInfo.dye) {
      var nextColor = String(itemInfo.dye).toLowerCase();
      if (mob.woolColor !== nextColor) {
        mob.woolColor = nextColor;
        var wKey = SHEEP_WOOL_COLORS[nextColor];
        if (wKey && B[wKey]) mob.woolBlockId = B[wKey];
        return { ok: true, action: 'dyeSheep', consumed: true, color: nextColor, mob: mob, sound: 'pop' };
      }
    }

    // 5. Wolf taming, collar dyeing, healing, breeding & sit/stand toggle
    if (mob.type === 'wolf') {
      if (!mob.tamed && itemId === (I.BONE || 155)) {
        mob._tameTries = (mob._tameTries || 0) + 1;
        var tamedNow = (rng() < (1 / 3)) || mob._tameTries >= 3;
        if (tamedNow) {
          mob.tamed = true;
          mob.owner = player || true;
          mob.angry = false;
          mob.sitting = false;
          mob.maxHp = Math.max(mob.maxHp || 8, 20);
          mob.hp = mob.maxHp;
          mob.collarColor = mob.collarColor || 'red';
          mob.tailAngle = 0.25 + (mob.hp / mob.maxHp) * 0.8;
        }
        return {
          ok: true,
          action: 'tameWolf',
          consumed: true,
          tamed: tamedNow,
          particles: tamedNow ? 'heart' : 'smoke',
          mob: mob
        };
      }
      if (mob.tamed) {
        if (itemInfo && itemInfo.dye) {
          mob.collarColor = String(itemInfo.dye).toLowerCase();
          return { ok: true, action: 'dyeWolfCollar', consumed: true, color: mob.collarColor, mob: mob };
        }
        if (isWolfMeatItem(itemId)) {
          var maxHp = mob.maxHp || 20;
          if (mob.hp < maxHp) {
            mob.hp = Math.min(maxHp, mob.hp + 4);
            mob.tailAngle = 0.25 + (mob.hp / maxHp) * 0.8;
            return { ok: true, action: 'healWolf', consumed: true, hp: mob.hp, particles: 'heart', mob: mob };
          }
          if (!mob.isBaby && !(mob.breedCooldown > 0) && !(mob.loveTimer > 0)) {
            mob.inLove = true;
            mob.loveTimer = 20.0;
            return { ok: true, action: 'breed', consumed: true, particles: 'heart', mob: mob };
          }
          if (mob.isBaby) {
            mob.babyAge = (mob.babyAge || 0) + 120;
            return { ok: true, action: 'accelerateGrowth', consumed: true, particles: 'happy', mob: mob };
          }
        }
        mob.sitting = !mob.sitting;
        return { ok: true, action: 'toggleWolfSit', consumed: false, sitting: !!mob.sitting, mob: mob };
      }
    }

    // 6. Saddle Pig
    if (mob.type === 'pig' && !mob.isBaby && !mob.saddled && itemId === (I.SADDLE || 332)) {
      mob.saddled = true;
      return { ok: true, action: 'saddlePig', consumed: true, mob: mob };
    }

    // 7. Feed / Breed Passive Animals (or accelerate baby growth)
    var breedFoods = getBreedFoodIds(mob.type);
    if (breedFoods.length > 0 && breedFoods.indexOf(itemId) >= 0) {
      if (mob.isBaby) {
        mob.babyAge = (mob.babyAge || 0) + 120;
        return { ok: true, action: 'accelerateGrowth', consumed: true, particles: 'happy', mob: mob };
      }
      if (!(mob.breedCooldown > 0) && !(mob.loveTimer > 0)) {
        mob.inLove = true;
        mob.loveTimer = 20.0;
        var res = { ok: true, action: 'breed', consumed: true, particles: 'heart', mob: mob, bredPartner: null, baby: null };

        // Optional immediate partner pairing if entities list is provided
        var mobs = o.mobs || (o.entities && o.entities.mobs);
        if (Array.isArray(mobs)) {
          for (var k = 0; k < mobs.length; k++) {
            var partner = mobs[k];
            if (!partner || partner === mob || partner.alive === false || partner.dead) continue;
            if (partner.type !== mob.type || partner.isBaby) continue;
            if (!(partner.loveTimer > 0) && !partner.inLove) continue;
            if (Math.hypot(partner.x - mob.x, partner.y - mob.y, partner.z - mob.z) <= 8.0) {
              mob.inLove = false;
              mob.loveTimer = 0;
              mob.breedCooldown = 60.0;
              partner.inLove = false;
              partner.loveTimer = 0;
              partner.breedCooldown = 60.0;
              var bx = (mob.x + partner.x) * 0.5;
              var by = Math.max(mob.y, partner.y);
              var bz = (mob.z + partner.z) * 0.5;
              res.bredPartner = partner;
              res.babyPos = [bx, by, bz];
              if (o.entities && typeof o.entities.spawnMob === 'function') {
                res.baby = o.entities.spawnMob(mob.type, bx, by, bz, { isBaby: true });
              }
              break;
            }
          }
        }
        return res;
      }
    }

    return null;
  }

  function updateWolfCompanionAI(world, mob, owner, ownerTarget, dt) {
    if (!mob || mob.type !== 'wolf' || !mob.tamed || mob.alive === false) {
      return { mode: 'none', desiredSpeed: 0, shouldAttack: false, shouldTeleport: false };
    }
    var ox = owner ? (owner.x !== undefined ? owner.x : (owner.pos ? owner.pos[0] : mob.x)) : mob.x;
    var oy = owner ? (owner.y !== undefined ? owner.y : (owner.pos ? owner.pos[1] : mob.y)) : mob.y;
    var oz = owner ? (owner.z !== undefined ? owner.z : (owner.pos ? owner.pos[2] : mob.z)) : mob.z;

    if (mob.sitting) {
      var sdx = ox - mob.x, sdz = oz - mob.z;
      return {
        mode: 'sit',
        desiredSpeed: 0,
        targetYaw: Math.hypot(sdx, sdz) > 0.2 ? Math.atan2(sdx, -sdz) : mob.yaw,
        shouldAttack: false,
        shouldTeleport: false
      };
    }

    // Adopt owner's combat target (never target owner or another tamed wolf)
    if (ownerTarget && ownerTarget.alive !== false && !ownerTarget.dead &&
        ownerTarget !== owner && !(ownerTarget.type === 'wolf' && ownerTarget.tamed)) {
      mob.targetMob = ownerTarget;
    }
    if (mob.targetMob && (mob.targetMob.alive === false || mob.targetMob.dead ||
        Math.hypot(mob.targetMob.x - mob.x, mob.targetMob.z - mob.z) > 18)) {
      mob.targetMob = null;
    }

    if (mob.targetMob) {
      var tdx = mob.targetMob.x - mob.x;
      var tdz = mob.targetMob.z - mob.z;
      var tDist = Math.hypot(tdx, mob.targetMob.y - mob.y, tdz);
      return {
        mode: 'attack',
        target: mob.targetMob,
        targetYaw: Math.hypot(tdx, tdz) > 0.1 ? Math.atan2(tdx, -tdz) : mob.yaw,
        desiredSpeed: (mob.speed || 3.0) * 1.25,
        shouldAttack: tDist <= 1.75 && (mob.attackCooldown || 0) <= 0,
        shouldTeleport: false
      };
    }

    var pdx = ox - mob.x;
    var pdz = oz - mob.z;
    var pDist = Math.hypot(pdx, oy - mob.y, pdz);
    if (pDist > 18.0) {
      return { mode: 'teleport', desiredSpeed: 0, shouldAttack: false, shouldTeleport: true, targetPos: [ox, oy, oz] };
    }
    if (pDist > 3.8) {
      return {
        mode: 'follow',
        targetYaw: Math.atan2(pdx, -pdz),
        desiredSpeed: pDist > 7.0 ? (mob.speed || 3.0) * 1.2 : (mob.speed || 3.0),
        shouldAttack: false,
        shouldTeleport: false
      };
    }
    return { mode: 'idle', desiredSpeed: 0, targetYaw: mob.yaw || 0, shouldAttack: false, shouldTeleport: false };
  }

  // =========================================================================
  // Public Namespace Export: MC.CombatAI
  // =========================================================================

  MC.CombatAI = {
    // Constants
    MOB_HITBOXES: MOB_HITBOXES,
    MOB_INVULN_SEC: MOB_INVULN_SEC,
    PLAYER_INVULN_SEC: PLAYER_INVULN_SEC,
    SURVIVAL_REACH: SURVIVAL_REACH,
    CREATIVE_REACH: CREATIVE_REACH,
    ARROW_GRAVITY: ARROW_GRAVITY,
    CREEPER_IGNITE_DIST: CREEPER_IGNITE_DIST,
    CREEPER_CANCEL_DIST: CREEPER_CANCEL_DIST,
    CREEPER_FUSE_DURATION: CREEPER_FUSE_DURATION,

    // Geometry, LOS & Voxel Safety
    getMobHitbox: getMobHitbox,
    getBlockCollisionHeight: getBlockCollisionHeight,
    isAABBFree: isAABBFree,
    hasHazardInAABB: hasHazardInAABB,
    hasHazardUnderFootprint: hasHazardUnderFootprint,
    hasGroundSupport: hasGroundSupport,
    getDropDepth: getDropDepth,
    hasLineOfSight: hasLineOfSight,
    raycastBlockDistance: raycastBlockDistance,
    canStepUp1Block: canStepUp1Block,
    updateMobSuffocation: updateMobSuffocation,
    computeWaterSwimming: computeWaterSwimming,

    // Pathfinding & Navigation
    computePath: computePath,
    updateMobNavigation: updateMobNavigation,

    // Mob AI Behaviors
    getTemptFoodIds: getTemptFoodIds,
    getBreedFoodIds: getBreedFoodIds,
    isWolfMeatItem: isWolfMeatItem,
    getSheepWoolId: getSheepWoolId,
    isPlayerTemptingMob: isPlayerTemptingMob,
    evaluateHostileAggro: evaluateHostileAggro,
    updateCreeperAI: updateCreeperAI,
    computeBallisticAim: computeBallisticAim,
    updateSkeletonAI: updateSkeletonAI,
    updateSpiderAI: updateSpiderAI,
    checkEndermanStare: checkEndermanStare,
    findEndermanTeleportPos: findEndermanTeleportPos,
    updatePassiveAnimalAI: updatePassiveAnimalAI,
    resolveMobInteraction: resolveMobInteraction,
    updateWolfCompanionAI: updateWolfCompanionAI,

    // Mob Visual Kinematics & Animation
    updateMobAnimation: updateMobAnimation,

    // Player Combat Feel, Projectiles, Loot & XP
    getPlayerReach: getPlayerReach,
    raycastMobAccurate: raycastMobAccurate,
    checkCriticalHit: checkCriticalHit,
    applyMobDamageWithIFrames: applyMobDamageWithIFrames,
    resolvePlayerMeleeAttack: resolvePlayerMeleeAttack,
    resolvePlayerIncomingDamage: resolvePlayerIncomingDamage,
    computeBowShot: computeBowShot,
    stepArrowPhysics: stepArrowPhysics,
    computeMobXP: computeMobXP,
    computeMobLoot: computeMobLoot,
    splitXpOrbs: splitXpOrbs
  };
})(typeof window !== 'undefined' ? (window.MC = window.MC || {}) : (globalThis.MC = globalThis.MC || {}));
