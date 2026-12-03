(function (MC) {
  'use strict';

  var TWO_PI = Math.PI * 2;
  var HALF_PI = Math.PI * 0.5;

  var MAX_PASSIVE_MOBS = 12;
  var MAX_HOSTILE_MOBS = 12;
  var MAX_PARTICLES = 300;
  var MAX_DROPS = 128;
  var MAX_ARROWS = 48;
  var MAX_XP_ORBS = 128;

  var GRAVITY = 26.0;
  var TERMINAL_VEL = -36.0;

  var PASSIVE_TYPES = ['pig', 'cow', 'sheep'];
  var HOSTILE_TYPES = ['zombie', 'creeper', 'skeleton'];

  var MOB_SPECS = {
    pig: {
      passive: true,
      hw: 0.42,
      h: 0.90,
      maxHp: 10,
      speed: 2.1,
      fleeSpeed: 4.1,
      attackDmg: 0,
      chaseDist: 0,
      burnsInDay: false
    },
    cow: {
      passive: true,
      hw: 0.45,
      h: 1.35,
      maxHp: 10,
      speed: 1.9,
      fleeSpeed: 3.7,
      attackDmg: 0,
      chaseDist: 0,
      burnsInDay: false
    },
    sheep: {
      passive: true,
      hw: 0.42,
      h: 1.25,
      maxHp: 8,
      speed: 2.0,
      fleeSpeed: 3.8,
      attackDmg: 0,
      chaseDist: 0,
      burnsInDay: false
    },
    zombie: {
      passive: false,
      hw: 0.34,
      h: 1.85,
      maxHp: 20,
      speed: 2.65,
      fleeSpeed: 2.65,
      attackDmg: 3,
      chaseDist: 18,
      burnsInDay: true
    },
    creeper: {
      passive: false,
      hw: 0.34,
      h: 1.65,
      maxHp: 20,
      speed: 2.45,
      fleeSpeed: 2.45,
      attackDmg: 0,
      chaseDist: 16,
      burnsInDay: false
    },
    skeleton: {
      passive: false,
      hw: 0.32,
      h: 1.85,
      maxHp: 20,
      speed: 2.55,
      fleeSpeed: 2.55,
      attackDmg: 3,
      chaseDist: 20,
      burnsInDay: true
    }
  };

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function randRange(lo, hi) {
    return lo + Math.random() * (hi - lo);
  }

  function randInt(lo, hi) {
    return lo + Math.floor(Math.random() * (hi - lo + 1));
  }

  function wrapAngle(a) {
    while (a > Math.PI) a -= TWO_PI;
    while (a < -Math.PI) a += TWO_PI;
    return a;
  }

  function lerpAngle(a, b, t) {
    return a + wrapAngle(b - a) * clamp(t, 0, 1);
  }

  function getBlocks() {
    return MC.BLOCKS || {
      AIR: 0,
      GRASS: 1,
      DIRT: 2,
      STONE: 3,
      BEDROCK: 11,
      WATER: 12,
      LAVA: 13,
      TORCH: 32,
      TNT: 35,
      WOOL: 42,
      NETHERRACK: 44,
      PORTAL: 46,
      FIRE: 54
    };
  }

  function getItems() {
    return MC.ITEMS || {
      STICK: 100,
      COAL: 101,
      IRON_INGOT: 102,
      GOLD_INGOT: 103,
      DIAMOND: 104,
      REDSTONE: 105,
      BRICK_ITEM: 106,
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
      LEATHER: 154,
      BONE: 155
    };
  }

  function getTex() {
    return MC.TEX || {
      TNT_SIDE: 45
    };
  }

  function isAudioLike(obj) {
    return !!(obj && (
      typeof obj.playHit === 'function' ||
      typeof obj.playExplosion === 'function' ||
      typeof obj.playFuse === 'function' ||
      typeof obj.playPickup === 'function' ||
      typeof obj.playXpOrb === 'function' ||
      typeof obj.playBowRelease === 'function'
    ));
  }

  function getAudio(explicitAudio, managerAudio) {
    if (isAudioLike(explicitAudio)) return explicitAudio;
    if (isAudioLike(managerAudio)) return managerAudio;
    return MC.Audio || null;
  }

  function callAudio(audio, fnName, arg) {
    if (audio && typeof audio[fnName] === 'function') {
      try {
        audio[fnName](arg);
      } catch (_) {}
    }
  }

  function getPlayerPos(player) {
    if (!player) return null;
    if (Array.isArray(player.pos)) return player.pos;
    if (player.pos && typeof player.pos.x === 'number') {
      return [player.pos.x, player.pos.y, player.pos.z];
    }
    if (typeof player.x === 'number' && typeof player.y === 'number' && typeof player.z === 'number') {
      return [player.x, player.y, player.z];
    }
    return null;
  }

  function isPlayerTargetable(player) {
    if (!player) return false;
    if (player.dead) return false;
    if (player.gameMode === 'creative' || player.gamemode === 'creative' || player.mode === 'creative' || player.creative === true) return false;
    if (typeof player.hp === 'number' && player.hp <= 0) return false;
    if (typeof player.health === 'number' && player.health <= 0) return false;
    return true;
  }

  function applyPlayerDamage(player, dmg, knockDir, audio, source) {
    if (!player || dmg <= 0 || !isPlayerTargetable(player)) return;
    var knockVec = knockDir
      ? [knockDir[0] * 6.5, Math.max(4.5, (knockDir[1] || 0) * 6.5), knockDir[2] * 6.5]
      : null;
    if (typeof player.damage === 'function') {
      player.damage(dmg, source || 'mob', audio, knockVec);
      return;
    }
    if (typeof player.takeDamage === 'function') {
      player.takeDamage(dmg, knockVec || knockDir);
      return;
    }
    if (typeof player.hurt === 'function') {
      player.hurt(dmg, knockVec || knockDir);
      return;
    }
    if (typeof player.hp === 'number') {
      player.hp = Math.max(0, player.hp - dmg);
    } else if (typeof player.health === 'number') {
      player.health = Math.max(0, player.health - dmg);
    }
    if (knockVec) {
      if (Array.isArray(player.vel)) {
        player.vel[0] += knockVec[0];
        player.vel[1] = Math.max(player.vel[1], knockVec[1]);
        player.vel[2] += knockVec[2];
      } else if (typeof player.vx === 'number') {
        player.vx += knockVec[0];
        player.vy = Math.max(player.vy || 0, knockVec[1]);
        player.vz += knockVec[2];
      }
    }
    callAudio(audio, 'playHurt');
  }

  function countItemInSlots(slots, itemId) {
    var total = 0;
    for (var i = 0; i < slots.length; i++) {
      var s = slots[i];
      if (s && s.id === itemId && s.count > 0) total += s.count;
    }
    return total;
  }

  function addToPlayerInventory(player, itemId, count) {
    if (!player || !player.inventory || count <= 0) return 0;
    var inv = player.inventory;

    // Inspectable slots array + addItem/add/give method
    var slots = Array.isArray(inv.slots) ? inv.slots : (Array.isArray(inv) ? inv : null);
    var addFn = typeof inv.addItem === 'function' ? inv.addItem
      : typeof inv.add === 'function' ? inv.add
      : typeof inv.give === 'function' ? inv.give
      : null;

    if (addFn) {
      var before = slots ? countItemInSlots(slots, itemId) : -1;
      var res = addFn.call(inv, itemId, count);
      if (slots) {
        var after = countItemInSlots(slots, itemId);
        var added = after - before;
        if (added > 0) return added;
        if (res === false) return 0;
      }
      if (res === false) return 0;
      return count;
    }

    // Raw slot array fallback
    if (slots) {
      var maxStack = 64;
      if (MC.Registry && typeof MC.Registry.getItemInfo === 'function') {
        var info = MC.Registry.getItemInfo(itemId);
        if (info && info.maxStack) maxStack = info.maxStack;
      }
      var rem = count;
      for (var i = 0; i < slots.length && rem > 0; i++) {
        if (slots[i] && slots[i].id === itemId && slots[i].count < maxStack) {
          var take = Math.min(rem, maxStack - slots[i].count);
          slots[i].count += take;
          rem -= take;
        }
      }
      for (var j = 0; j < slots.length && rem > 0; j++) {
        if (!slots[j] || slots[j].count <= 0) {
          var put = Math.min(rem, maxStack);
          slots[j] = { id: itemId, count: put };
          rem -= put;
        }
      }
      return count - rem;
    }

    return 0;
  }

  function isSolidBlock(world, x, y, z) {
    if (!world) return false;
    var bx = Math.floor(x);
    var by = Math.floor(y);
    var bz = Math.floor(z);
    if (typeof world.isSolid === 'function') return !!world.isSolid(bx, by, bz);
    if (typeof world.getBlock === 'function') {
      var id = world.getBlock(bx, by, bz);
      if (!id) return false;
      if (MC.Registry && typeof MC.Registry.getBlockInfo === 'function') {
        var info = MC.Registry.getBlockInfo(id);
        return info ? !!info.solid : id !== 0;
      }
      var B = getBlocks();
      return id !== B.AIR && id !== B.WATER && id !== B.LAVA;
    }
    return false;
  }

  function isWaterBlock(world, x, y, z) {
    if (!world) return false;
    var bx = Math.floor(x);
    var by = Math.floor(y);
    var bz = Math.floor(z);
    if (typeof world.isWater === 'function') return !!world.isWater(bx, by, bz);
    if (typeof world.getBlock === 'function') return world.getBlock(bx, by, bz) === getBlocks().WATER;
    return false;
  }

  function isLavaBlock(world, x, y, z) {
    if (!world) return false;
    var bx = Math.floor(x);
    var by = Math.floor(y);
    var bz = Math.floor(z);
    if (typeof world.isLava === 'function') return !!world.isLava(bx, by, bz);
    if (typeof world.getBlock === 'function') return world.getBlock(bx, by, bz) === getBlocks().LAVA;
    return false;
  }

  function sampleSkyLight(world, x, y, z) {
    if (!world) return 15;
    var bx = Math.floor(x);
    var by = Math.floor(y);
    var bz = Math.floor(z);
    if (typeof world.getSkyLight === 'function') {
      return clamp(world.getSkyLight(bx, by, bz) | 0, 0, 15);
    }
    if (typeof world.getPackedLight === 'function') {
      return clamp((world.getPackedLight(bx, by, bz) >> 4) & 15, 0, 15);
    }
    return 15;
  }

  function sampleBlockLight(world, x, y, z) {
    if (!world) return 0;
    var bx = Math.floor(x);
    var by = Math.floor(y);
    var bz = Math.floor(z);
    if (typeof world.getBlockLight === 'function') {
      return clamp(world.getBlockLight(bx, by, bz) | 0, 0, 15);
    }
    if (typeof world.getPackedLight === 'function') {
      return clamp(world.getPackedLight(bx, by, bz) & 15, 0, 15);
    }
    return 0;
  }

  function samplePackedLight(world, x, y, z) {
    if (!world) return 240; // sky=15, block=0
    var bx = Math.floor(x);
    var by = Math.floor(y);
    var bz = Math.floor(z);
    if (typeof world.getPackedLight === 'function') {
      var packed = world.getPackedLight(bx, by, bz);
      if (typeof packed === 'number' && isFinite(packed)) {
        return clamp(Math.floor(packed), 0, 255);
      }
    }
    return (sampleSkyLight(world, bx, by, bz) << 4) | sampleBlockLight(world, bx, by, bz);
  }

  function aabbCollides(world, x, y, z, hw, h) {
    var eps = 0.001;
    var minX = Math.floor(x - hw + eps);
    var maxX = Math.floor(x + hw - eps);
    var minY = Math.floor(y + eps);
    var maxY = Math.floor(y + h - eps);
    var minZ = Math.floor(z - hw + eps);
    var maxZ = Math.floor(z + hw - eps);

    for (var by = minY; by <= maxY; by++) {
      for (var bz = minZ; bz <= maxZ; bz++) {
        for (var bx = minX; bx <= maxX; bx++) {
          if (isSolidBlock(world, bx, by, bz)) return true;
        }
      }
    }
    return false;
  }

  function moveAABB(world, ent, dt, allowAutoJump) {
    var hw = ent.hw;
    var h = ent.h;
    var hitX = false;
    var hitZ = false;

    // Horizontal X
    var nx = ent.x + ent.vx * dt;
    if (!aabbCollides(world, nx, ent.y, ent.z, hw, h)) {
      ent.x = nx;
    } else {
      hitX = true;
      ent.vx = 0;
    }

    // Horizontal Z
    var nz = ent.z + ent.vz * dt;
    if (!aabbCollides(world, ent.x, ent.y, nz, hw, h)) {
      ent.z = nz;
    } else {
      hitZ = true;
      ent.vz = 0;
    }

    // Auto-jump up 1-block ledges when blocked horizontally on ground or in water
    if (allowAutoJump && (hitX || hitZ) && (ent.onGround || ent.inWater)) {
      var stepX = ent.x + (hitX ? Math.sin(ent.yaw) * 0.35 : 0);
      var stepZ = ent.z + (hitZ ? -Math.cos(ent.yaw) * 0.35 : 0);
      if (!aabbCollides(world, stepX, ent.y + 1.05, stepZ, hw, h)) {
        ent.vy = 8.4;
        ent.onGround = false;
      }
    }

    // Vertical Y
    var ny = ent.y + ent.vy * dt;
    if (!aabbCollides(world, ent.x, ny, ent.z, hw, h)) {
      ent.y = ny;
      ent.onGround = false;
    } else {
      if (ent.vy < 0) {
        ent.y = Math.floor(ny) + 1.0;
        ent.onGround = true;
      } else {
        ent.y = Math.ceil(ny + h) - h - 0.002;
      }
      ent.vy = 0;
    }

    return hitX || hitZ;
  }

  function getItemVisual(itemId) {
    // Check block textures via MC.Registry first
    if (itemId > 0 && itemId < 100 && MC.Registry && typeof MC.Registry.getFaceTex === 'function') {
      var faces = [
        MC.Registry.getFaceTex(itemId, 0),
        MC.Registry.getFaceTex(itemId, 1),
        MC.Registry.getFaceTex(itemId, 2),
        MC.Registry.getFaceTex(itemId, 3),
        MC.Registry.getFaceTex(itemId, 4),
        MC.Registry.getFaceTex(itemId, 5)
      ];
      return { texLayer: faces[2], faces: faces, color: [1, 1, 1, 1], isBlock: true };
    }

    var I = getItems();
    var B = getBlocks();
    if (itemId === B.WOOL) return { texLayer: (MC.TEX && MC.TEX.WOOL !== undefined) ? MC.TEX.WOOL : 54, color: [0.95, 0.94, 0.90, 1], isBlock: true };
    if (itemId === B.TNT) return { texLayer: getTex().TNT_SIDE || 45, color: [1, 1, 1, 1], isBlock: true };
    if (itemId === I.RAW_PORK) return { color: [0.94, 0.54, 0.56, 1], isBlock: false };
    if (itemId === I.COOKED_PORK) return { color: [0.76, 0.50, 0.32, 1], isBlock: false };
    if (itemId === I.RAW_BEEF) return { color: [0.80, 0.22, 0.20, 1], isBlock: false };
    if (itemId === I.COOKED_BEEF) return { color: [0.52, 0.28, 0.16, 1], isBlock: false };
    if (itemId === I.APPLE) return { color: [0.88, 0.14, 0.16, 1], isBlock: false };
    if (itemId === I.BREAD) return { color: [0.82, 0.62, 0.28, 1], isBlock: false };
    if (itemId === I.STICK) return { color: [0.54, 0.38, 0.20, 1], isBlock: false };
    if (itemId === I.COAL) return { color: [0.16, 0.16, 0.18, 1], isBlock: false };
    if (itemId === I.IRON_INGOT) return { color: [0.85, 0.86, 0.88, 1], isBlock: false };
    if (itemId === I.GOLD_INGOT) return { color: [0.98, 0.82, 0.22, 1], isBlock: false };
    if (itemId === I.DIAMOND) return { color: [0.30, 0.90, 0.95, 1], isBlock: false };
    if (itemId === I.REDSTONE) return { color: [0.86, 0.12, 0.12, 1], isBlock: false };
    if (itemId === I.BRICK_ITEM) return { color: [0.68, 0.32, 0.24, 1], isBlock: false };
    if (itemId === I.BOW) return { color: [0.58, 0.38, 0.18, 1], isBlock: false };
    if (itemId === I.ARROW) return { color: [0.78, 0.72, 0.60, 1], isBlock: false };
    if (itemId === I.FLINT_AND_STEEL) return { color: [0.56, 0.58, 0.62, 1], isBlock: false };
    if (itemId === I.BUCKET) return { color: [0.76, 0.78, 0.82, 1], isBlock: false };
    if (itemId === I.WATER_BUCKET) return { color: [0.24, 0.54, 0.92, 1], isBlock: false };
    if (itemId === I.LAVA_BUCKET) return { color: [0.95, 0.42, 0.10, 1], isBlock: false };
    if (itemId === I.LEATHER) return { color: [0.64, 0.36, 0.20, 1], isBlock: false };
    if (itemId === I.BONE) return { color: [0.92, 0.90, 0.84, 1], isBlock: false };
    if (itemId >= 142 && itemId <= 145) return { color: [0.62, 0.36, 0.20, 1], isBlock: false }; // leather armor
    if (itemId >= 146 && itemId <= 149) return { color: [0.84, 0.86, 0.90, 1], isBlock: false }; // iron armor
    if (itemId >= 150 && itemId <= 153) return { color: [0.28, 0.88, 0.92, 1], isBlock: false }; // diamond armor

    // Tools & weapons tinted by tier
    if (itemId >= 110 && itemId <= 125) {
      var tier = (itemId - 110) % 4;
      if (tier === 0) return { color: [0.62, 0.44, 0.24, 1], isBlock: false }; // wood
      if (tier === 1) return { color: [0.55, 0.56, 0.58, 1], isBlock: false }; // stone
      if (tier === 2) return { color: [0.86, 0.87, 0.90, 1], isBlock: false }; // iron
      return { color: [0.28, 0.88, 0.92, 1], isBlock: false };                 // diamond
    }
    return { color: [0.82, 0.78, 0.72, 1], isBlock: itemId < 100 };
  }

  // Hierarchical forward-kinematics helper:
  // Transforms a body part attached at local joint (jx, jy, jz) with local center offset (ox, oy, oz)
  // rotated around the joint by (rotX, rotZ) and then around mob root by bodyRotY = -mob.yaw.
  function emitPart(out, rootX, rootY, rootZ, bodyRotY, scale, jx, jy, jz, ox, oy, oz, sx, sy, sz, rotX, rotZ, color, light, flash) {
    var cx = Math.cos(rotX), snx = Math.sin(rotX);
    var cz = Math.cos(rotZ), snz = Math.sin(rotZ);
    var cy = Math.cos(bodyRotY), sny = Math.sin(bodyRotY);

    // Apply local Z then X rotation to part offset from joint
    var rx0 = ox * cz - oy * snz;
    var ry0 = ox * snz + oy * cz;
    var rz0 = oz;

    var rx1 = rx0;
    var ry1 = ry0 * cx - rz0 * snx;
    var rz1 = ry0 * snx + rz0 * cx;

    // Combine with joint position in mob local space & apply uniform swell scale
    var lx = (jx + rx1) * scale;
    var ly = (jy + ry1) * scale;
    var lz = (jz + rz1) * scale;

    // Rotate around mob Y axis (standard right-handed R_y(bodyRotY))
    var wx = rootX + lx * cy + lz * sny;
    var wy = rootY + ly;
    var wz = rootZ - lx * sny + lz * cy;

    out.push({
      pos: [wx, wy, wz],
      size: [sx * scale, sy * scale, sz * scale],
      rotY: bodyRotY,
      rotX: rotX,
      rotZ: rotZ,
      color: color,
      light: light,
      flash: flash
    });
  }

  function EntityManager(world, audio) {
    this.world = world || null;
    this.audio = audio || null;
    this.mobs = [];
    this.drops = [];
    this.tnts = [];
    this.arrows = [];
    this.xpOrbs = [];
    this.particles = [];
    this.boxes = [];

    this._nextId = 1;
    this._spawnTimer = 1.0;
    this._ambientTimer = 0.2;
    this._time = 0;
  }

  EntityManager.MAX_PASSIVE_MOBS = MAX_PASSIVE_MOBS;
  EntityManager.MAX_HOSTILE_MOBS = MAX_HOSTILE_MOBS;
  EntityManager.MAX_PARTICLES = MAX_PARTICLES;

  EntityManager.prototype.clear = function () {
    this.mobs.length = 0;
    this.drops.length = 0;
    this.tnts.length = 0;
    this.arrows.length = 0;
    this.xpOrbs.length = 0;
    this.particles.length = 0;
    this.boxes.length = 0;
  };

  EntityManager.prototype.getStats = function () {
    var passive = 0;
    var hostile = 0;
    for (var i = 0; i < this.mobs.length; i++) {
      if (this.mobs[i].passive) passive++;
      else hostile++;
    }
    return {
      mobs: this.mobs.length,
      passive: passive,
      hostile: hostile,
      drops: this.drops.length,
      tnts: this.tnts.length,
      arrows: this.arrows.length,
      xpOrbs: this.xpOrbs.length,
      particles: this.particles.length
    };
  };

  EntityManager.prototype.spawnMob = function (type, x, y, z) {
    var key = String(type || 'pig').toLowerCase();
    var spec = MOB_SPECS[key] || MOB_SPECS.pig;
    if (!MOB_SPECS[key]) key = 'pig';

    var mob = {
      id: this._nextId++,
      type: key,
      passive: spec.passive,
      x: x,
      y: y,
      z: z,
      vx: 0,
      vy: 0,
      vz: 0,
      hw: spec.hw,
      h: spec.h,
      yaw: Math.random() * TWO_PI,
      targetYaw: Math.random() * TWO_PI,
      headYaw: 0,
      headPitch: 0,
      hp: spec.maxHp,
      maxHp: spec.maxHp,
      speed: spec.speed,
      fleeSpeed: spec.fleeSpeed,
      attackDmg: spec.attackDmg,
      chaseDist: spec.chaseDist,
      burnsInDay: spec.burnsInDay,
      alive: true,
      onGround: false,
      inWater: false,
      wasInWater: false,
      walkPhase: Math.random() * TWO_PI,
      walkAmp: 0,
      aiTimer: randRange(1.0, 3.5),
      wanderMoving: Math.random() < 0.65,
      grazeTimer: 0,
      panicTimer: 0,
      hurtFlash: 0,
      hurtCooldown: 0,
      attackCooldown: 0,
      fireTimer: 0,
      fireDmgTimer: 0,
      // Creeper-specific fuse state
      fusing: false,
      fuseTimer: 0,
      fuseDuration: 1.5,
      // Skeleton bow cooldown
      shootCooldown: randRange(0.8, 1.6),
      strafeDir: Math.random() < 0.5 ? 1 : -1
    };

    this.mobs.push(mob);
    return mob;
  };

  EntityManager.prototype.spawnDrop = function (x, y, z, itemId, count, opts) {
    if (!itemId || count <= 0) return null;
    if (this.drops.length >= MAX_DROPS) {
      this.drops.shift();
    }
    var angle = Math.random() * TWO_PI;
    var spd = (opts && typeof opts.speed === 'number') ? opts.speed : randRange(0.8, 2.0);
    var drop = {
      id: this._nextId++,
      x: x,
      y: y,
      z: z,
      vx: (opts && typeof opts.vx === 'number') ? opts.vx : Math.cos(angle) * spd,
      vy: (opts && typeof opts.vy === 'number') ? opts.vy : randRange(2.8, 4.2),
      vz: (opts && typeof opts.vz === 'number') ? opts.vz : Math.sin(angle) * spd,
      hw: 0.16,
      h: 0.30,
      itemId: itemId,
      count: count || 1,
      age: 0,
      maxAge: 300,
      pickupDelay: (opts && typeof opts.pickupDelay === 'number') ? opts.pickupDelay : 0,
      spin: Math.random() * TWO_PI,
      onGround: false,
      alive: true
    };
    this.drops.push(drop);
    return drop;
  };

  EntityManager.prototype.spawnTNT = function (x, y, z, fuseSec) {
    var angle = Math.random() * TWO_PI;
    var tnt = {
      id: this._nextId++,
      x: x,
      y: y,
      z: z,
      vx: Math.cos(angle) * 0.7,
      vy: 4.2,
      vz: Math.sin(angle) * 0.7,
      hw: 0.49,
      h: 0.98,
      fuse: typeof fuseSec === 'number' ? fuseSec : 3.5,
      maxFuse: typeof fuseSec === 'number' ? fuseSec : 3.5,
      smokeTimer: 0,
      onGround: false,
      alive: true
    };
    this.tnts.push(tnt);
    callAudio(getAudio(null, this.audio), 'playFuse');
    return tnt;
  };

  EntityManager.prototype.spawnPrimedTnt = EntityManager.prototype.spawnTNT;
  EntityManager.prototype.igniteTNT = EntityManager.prototype.spawnTNT;

  EntityManager.prototype.spawnArrow = function (x, y, z, vx, vy, vz, owner, damage) {
    if (this.arrows.length >= MAX_ARROWS) {
      this.arrows.shift();
    }
    var arrowOwner = owner || 'skeleton';
    var arrow = {
      id: this._nextId++,
      x: x,
      y: y,
      z: z,
      vx: vx,
      vy: vy,
      vz: vz,
      owner: arrowOwner,
      fromPlayer: arrowOwner === 'player',
      damage: typeof damage === 'number' ? damage : 3,
      stuck: false,
      age: 0,
      maxAge: 8.0,
      alive: true
    };
    this.arrows.push(arrow);
    return arrow;
  };

  EntityManager.prototype.spawnPlayerArrow = function (origin, dir, speed, damage, audio) {
    if (!origin || !dir) return null;
    var ox = Array.isArray(origin) ? origin[0] : (origin.x || 0);
    var oy = Array.isArray(origin) ? origin[1] : (origin.y || 0);
    var oz = Array.isArray(origin) ? origin[2] : (origin.z || 0);
    var dx = Array.isArray(dir) ? dir[0] : (dir.x || 0);
    var dy = Array.isArray(dir) ? dir[1] : (dir.y || 0);
    var dz = Array.isArray(dir) ? dir[2] : (dir.z || 0);
    var len = Math.hypot(dx, dy, dz) || 1;
    dx /= len;
    dy /= len;
    dz /= len;

    var spd = (typeof speed === 'number' && isFinite(speed) && speed > 0) ? speed : 28.0;
    var dmg = (typeof damage === 'number' && isFinite(damage) && damage > 0) ? damage : 6;
    var arrow = this.spawnArrow(ox, oy, oz, dx * spd, dy * spd, dz * spd, 'player', dmg);
    arrow.fromPlayer = true;
    var snd = getAudio(audio, this.audio);
    if (snd && typeof snd.playBowRelease === 'function') {
      callAudio(snd, 'playBowRelease');
    } else {
      callAudio(snd, 'playBow');
    }
    return arrow;
  };

  EntityManager.prototype.spawnXP = function (x, y, z, amount, opts) {
    var amt = Math.max(1, Math.round(typeof amount === 'number' && isFinite(amount) ? amount : 1));
    if (this.xpOrbs.length >= MAX_XP_ORBS) {
      this.xpOrbs.shift();
    }
    var angle = Math.random() * TWO_PI;
    var spd = randRange(0.7, 1.8);
    var orb = {
      id: this._nextId++,
      x: x,
      y: y,
      z: z,
      vx: (opts && typeof opts.vx === 'number') ? opts.vx : Math.cos(angle) * spd,
      vy: (opts && typeof opts.vy === 'number') ? opts.vy : randRange(2.4, 3.8),
      vz: (opts && typeof opts.vz === 'number') ? opts.vz : Math.sin(angle) * spd,
      hw: 0.11,
      h: 0.22,
      size: 0.16,
      amount: amt,
      age: 0,
      maxAge: 180,
      pickupDelay: (opts && typeof opts.pickupDelay === 'number') ? opts.pickupDelay : 0,
      spin: Math.random() * TWO_PI,
      onGround: false,
      alive: true
    };
    this.xpOrbs.push(orb);
    return orb;
  };

  EntityManager.prototype._pushParticle = function (p) {
    if (this.particles.length >= MAX_PARTICLES) {
      this.particles.shift();
    }
    this.particles.push(p);
    return p;
  };

  EntityManager.prototype.spawnBlockBreak = function (x, y, z, texLayer) {
    var count = 16;
    for (var i = 0; i < count; i++) {
      var px = x + randRange(0.1, 0.9);
      var py = y + randRange(0.1, 0.9);
      var pz = z + randRange(0.1, 0.9);
      this._pushParticle({
        x: px,
        y: py,
        z: pz,
        vx: (px - (x + 0.5)) * randRange(4.0, 7.5) + randRange(-1.0, 1.0),
        vy: randRange(2.2, 5.8),
        vz: (pz - (z + 0.5)) * randRange(4.0, 7.5) + randRange(-1.0, 1.0),
        size: randRange(0.12, 0.21),
        gravity: 22.0,
        age: 0,
        maxAge: randRange(0.50, 0.92),
        texLayer: typeof texLayer === 'number' ? texLayer : undefined,
        color: [1, 1, 1, 1],
        fullBright: false,
        rotY: Math.random() * TWO_PI,
        rotX: Math.random() * TWO_PI,
        spin: randRange(-6, 6),
        bounce: 0.25
      });
    }
  };

  EntityManager.prototype.spawnBlockDig = function (x, y, z, texLayer) {
    var count = 4;
    for (var i = 0; i < count; i++) {
      this._pushParticle({
        x: x + randRange(0.15, 0.85),
        y: y + randRange(0.15, 0.85),
        z: z + randRange(0.15, 0.85),
        vx: randRange(-2.4, 2.4),
        vy: randRange(1.4, 3.6),
        vz: randRange(-2.4, 2.4),
        size: randRange(0.09, 0.14),
        gravity: 20.0,
        age: 0,
        maxAge: randRange(0.28, 0.48),
        texLayer: typeof texLayer === 'number' ? texLayer : undefined,
        color: [1, 1, 1, 1],
        fullBright: false,
        rotY: Math.random() * TWO_PI,
        rotX: Math.random() * TWO_PI,
        spin: randRange(-8, 8),
        bounce: 0.15
      });
    }
  };

  EntityManager.prototype.spawnBlockParticles = function (x, y, z, blockId, count) {
    var texLayer;
    if (MC.Registry && typeof MC.Registry.getFaceTex === 'function') {
      texLayer = MC.Registry.getFaceTex(blockId, 2);
    }
    var bx = Math.floor(x);
    var by = Math.floor(y);
    var bz = Math.floor(z);
    if (typeof count === 'number' && count < 8) {
      this.spawnBlockDig(bx, by, bz, texLayer);
    } else {
      this.spawnBlockBreak(bx, by, bz, texLayer);
    }
  };

  EntityManager.prototype.spawnExplosion = function (x, y, z) {
    // Expanding smoke cloud puffs
    for (var i = 0; i < 24; i++) {
      var theta = Math.random() * TWO_PI;
      var phi = randRange(-0.6, 1.2);
      var spd = randRange(2.5, 9.5);
      var shade = randRange(0.55, 0.96);
      this._pushParticle({
        x: x + randRange(-0.5, 0.5),
        y: y + randRange(-0.3, 0.6),
        z: z + randRange(-0.5, 0.5),
        vx: Math.cos(theta) * Math.cos(phi) * spd,
        vy: Math.sin(phi) * spd + randRange(1.0, 3.5),
        vz: Math.sin(theta) * Math.cos(phi) * spd,
        size: randRange(0.35, 0.72),
        gravity: -1.8,
        drag: 2.6,
        age: 0,
        maxAge: randRange(0.55, 1.15),
        color: [shade, shade, shade, 0.92],
        fullBright: false,
        rotY: Math.random() * TWO_PI,
        rotX: Math.random() * TWO_PI,
        spin: randRange(-2.5, 2.5),
        bounce: 0
      });
    }
    // Bright orange/yellow fiery sparks
    for (var j = 0; j < 14; j++) {
      var a = Math.random() * TWO_PI;
      var s = randRange(4.0, 12.0);
      var hot = Math.random();
      this._pushParticle({
        x: x + randRange(-0.3, 0.3),
        y: y + randRange(-0.2, 0.4),
        z: z + randRange(-0.3, 0.3),
        vx: Math.cos(a) * s,
        vy: randRange(2.0, 8.5),
        vz: Math.sin(a) * s,
        size: randRange(0.16, 0.30),
        gravity: 16.0,
        age: 0,
        maxAge: randRange(0.35, 0.75),
        color: [1.0, 0.45 + hot * 0.48, 0.08 + hot * 0.12, 1.0],
        fullBright: true,
        rotY: Math.random() * TWO_PI,
        rotX: Math.random() * TWO_PI,
        spin: randRange(-7, 7),
        bounce: 0.2
      });
    }
  };

  EntityManager.prototype.spawnSplash = function (x, y, z) {
    for (var i = 0; i < 10; i++) {
      var a = Math.random() * TWO_PI;
      var spd = randRange(0.8, 3.0);
      var bright = randRange(0.75, 1.0);
      this._pushParticle({
        x: x + randRange(-0.25, 0.25),
        y: y + randRange(0.0, 0.2),
        z: z + randRange(-0.25, 0.25),
        vx: Math.cos(a) * spd,
        vy: randRange(2.4, 5.4),
        vz: Math.sin(a) * spd,
        size: randRange(0.08, 0.14),
        gravity: 18.0,
        age: 0,
        maxAge: randRange(0.35, 0.68),
        color: [0.35 * bright, 0.68 * bright, 1.0, 0.85],
        fullBright: false,
        rotY: Math.random() * TWO_PI,
        rotX: 0,
        spin: randRange(-4, 4),
        bounce: 0
      });
    }
  };

  EntityManager.prototype.spawnTorchFlame = function (x, y, z) {
    // Glowing flame core
    this._pushParticle({
      x: x + randRange(-0.04, 0.04),
      y: y + randRange(-0.02, 0.04),
      z: z + randRange(-0.04, 0.04),
      vx: randRange(-0.12, 0.12),
      vy: randRange(0.35, 0.75),
      vz: randRange(-0.12, 0.12),
      size: randRange(0.07, 0.11),
      gravity: -0.4,
      age: 0,
      maxAge: randRange(0.38, 0.65),
      color: [1.0, randRange(0.55, 0.88), 0.12, 1.0],
      fullBright: true,
      rotY: Math.random() * TWO_PI,
      rotX: 0,
      spin: randRange(-2, 2),
      bounce: 0
    });
    // Occasional tiny rising smoke wisp
    if (Math.random() < 0.45) {
      var g = randRange(0.32, 0.52);
      this._pushParticle({
        x: x + randRange(-0.05, 0.05),
        y: y + 0.06,
        z: z + randRange(-0.05, 0.05),
        vx: randRange(-0.18, 0.18),
        vy: randRange(0.55, 0.95),
        vz: randRange(-0.18, 0.18),
        size: randRange(0.08, 0.13),
        gravity: -0.5,
        age: 0,
        maxAge: randRange(0.55, 0.90),
        color: [g, g, g, 0.75],
        fullBright: false,
        rotY: Math.random() * TWO_PI,
        rotX: 0,
        spin: randRange(-1.5, 1.5),
        bounce: 0
      });
    }
  };

  EntityManager.prototype.spawnDeathPoof = function (x, y, z) {
    for (var i = 0; i < 16; i++) {
      var a = Math.random() * TWO_PI;
      var spd = randRange(0.6, 2.6);
      var w = randRange(0.86, 1.0);
      this._pushParticle({
        x: x + randRange(-0.35, 0.35),
        y: y + randRange(-0.35, 0.45),
        z: z + randRange(-0.35, 0.35),
        vx: Math.cos(a) * spd,
        vy: randRange(0.8, 2.6),
        vz: Math.sin(a) * spd,
        size: randRange(0.18, 0.34),
        gravity: -1.4,
        drag: 2.2,
        age: 0,
        maxAge: randRange(0.45, 0.85),
        color: [w, w, w, 0.9],
        fullBright: false,
        rotY: Math.random() * TWO_PI,
        rotX: Math.random() * TWO_PI,
        spin: randRange(-2, 2),
        bounce: 0
      });
    }
  };

  EntityManager.prototype._spawnSmokePuff = function (x, y, z) {
    var g = randRange(0.45, 0.72);
    this._pushParticle({
      x: x + randRange(-0.12, 0.12),
      y: y,
      z: z + randRange(-0.12, 0.12),
      vx: randRange(-0.3, 0.3),
      vy: randRange(0.9, 1.8),
      vz: randRange(-0.3, 0.3),
      size: randRange(0.12, 0.20),
      gravity: -0.6,
      age: 0,
      maxAge: randRange(0.4, 0.75),
      color: [g, g, g, 0.8],
      fullBright: false,
      rotY: Math.random() * TWO_PI,
      rotX: 0,
      spin: randRange(-2, 2),
      bounce: 0
    });
  };

  EntityManager.prototype.spawnSmoke = EntityManager.prototype._spawnSmokePuff;

  EntityManager.prototype.spawnFizz = function (x, y, z) {
    for (var i = 0; i < 8; i++) {
      var g = randRange(0.65, 0.92);
      this._pushParticle({
        x: x + randRange(-0.35, 0.35),
        y: y + randRange(0.0, 0.35),
        z: z + randRange(-0.35, 0.35),
        vx: randRange(-0.8, 0.8),
        vy: randRange(1.0, 2.4),
        vz: randRange(-0.8, 0.8),
        size: randRange(0.14, 0.24),
        gravity: -0.7,
        drag: 1.5,
        age: 0,
        maxAge: randRange(0.45, 0.85),
        color: [g, g, g, 0.85],
        fullBright: false,
        rotY: Math.random() * TWO_PI,
        rotX: 0,
        spin: randRange(-2, 2),
        bounce: 0
      });
    }
  };

  EntityManager.prototype.spawnPortalParticle = function (x, y, z) {
    var angle = Math.random() * TWO_PI;
    var spd = randRange(0.35, 1.1);
    var tint = Math.random();
    this._pushParticle({
      x: x,
      y: y,
      z: z,
      vx: Math.cos(angle) * spd,
      vy: randRange(-0.3, 0.65),
      vz: Math.sin(angle) * spd,
      size: randRange(0.07, 0.13),
      gravity: -0.15,
      drag: 1.4,
      age: 0,
      maxAge: randRange(0.55, 1.05),
      color: [0.58 + tint * 0.32, 0.14 + tint * 0.12, 0.88 + tint * 0.12, 0.92],
      fullBright: true,
      rotY: Math.random() * TWO_PI,
      rotX: Math.random() * TWO_PI,
      spin: randRange(-5, 5),
      bounce: 0
    });
  };

  EntityManager.prototype._spawnArrowHitParticles = function (x, y, z) {
    for (var i = 0; i < 7; i++) {
      var a = Math.random() * TWO_PI;
      var spd = randRange(1.6, 4.4);
      this._pushParticle({
        x: x + randRange(-0.1, 0.1),
        y: y + randRange(-0.1, 0.1),
        z: z + randRange(-0.1, 0.1),
        vx: Math.cos(a) * spd,
        vy: randRange(1.2, 3.8),
        vz: Math.sin(a) * spd,
        size: randRange(0.07, 0.12),
        gravity: 16.0,
        age: 0,
        maxAge: randRange(0.24, 0.45),
        color: [0.98, 0.86, 0.48, 1.0],
        fullBright: true,
        rotY: Math.random() * TWO_PI,
        rotX: Math.random() * TWO_PI,
        spin: randRange(-8, 8),
        bounce: 0.2
      });
    }
  };

  EntityManager.prototype.raycastMob = function (origin, dir, maxDist) {
    if (!origin || !dir) return null;
    var ox = Array.isArray(origin) ? origin[0] : origin.x;
    var oy = Array.isArray(origin) ? origin[1] : origin.y;
    var oz = Array.isArray(origin) ? origin[2] : origin.z;

    var dx = Array.isArray(dir) ? dir[0] : dir.x;
    var dy = Array.isArray(dir) ? dir[1] : dir.y;
    var dz = Array.isArray(dir) ? dir[2] : dir.z;

    var len = Math.hypot(dx, dy, dz);
    if (len < 1e-6) return null;
    dx /= len;
    dy /= len;
    dz /= len;

    var bestDist = typeof maxDist === 'number' ? maxDist : 4.5;
    var bestMob = null;
    var pad = 0.12;

    for (var i = 0; i < this.mobs.length; i++) {
      var m = this.mobs[i];
      if (!m.alive) continue;

      var minX = m.x - (m.hw + pad);
      var maxX = m.x + (m.hw + pad);
      var minY = m.y - 0.04;
      var maxY = m.y + m.h + 0.08;
      var minZ = m.z - (m.hw + pad);
      var maxZ = m.z + (m.hw + pad);

      var tmin = 0;
      var tmax = bestDist;

      // X slab
      if (Math.abs(dx) < 1e-8) {
        if (ox < minX || ox > maxX) continue;
      } else {
        var invX = 1 / dx;
        var tx1 = (minX - ox) * invX;
        var tx2 = (maxX - ox) * invX;
        if (tx1 > tx2) { var tmpX = tx1; tx1 = tx2; tx2 = tmpX; }
        if (tx1 > tmin) tmin = tx1;
        if (tx2 < tmax) tmax = tx2;
        if (tmin > tmax) continue;
      }

      // Y slab
      if (Math.abs(dy) < 1e-8) {
        if (oy < minY || oy > maxY) continue;
      } else {
        var invY = 1 / dy;
        var ty1 = (minY - oy) * invY;
        var ty2 = (maxY - oy) * invY;
        if (ty1 > ty2) { var tmpY = ty1; ty1 = ty2; ty2 = tmpY; }
        if (ty1 > tmin) tmin = ty1;
        if (ty2 < tmax) tmax = ty2;
        if (tmin > tmax) continue;
      }

      // Z slab
      if (Math.abs(dz) < 1e-8) {
        if (oz < minZ || oz > maxZ) continue;
      } else {
        var invZ = 1 / dz;
        var tz1 = (minZ - oz) * invZ;
        var tz2 = (maxZ - oz) * invZ;
        if (tz1 > tz2) { var tmpZ = tz1; tz1 = tz2; tz2 = tmpZ; }
        if (tz1 > tmin) tmin = tz1;
        if (tz2 < tmax) tmax = tz2;
        if (tmin > tmax) continue;
      }

      if (tmin >= 0 && tmin < bestDist) {
        bestDist = tmin;
        bestMob = m;
      }
    }

    if (!bestMob) return null;
    return {
      mob: bestMob,
      dist: bestDist,
      hitPos: [ox + dx * bestDist, oy + dy * bestDist, oz + dz * bestDist]
    };
  };

  EntityManager.prototype._dropMobLoot = function (mob) {
    var I = getItems();
    var B = getBlocks();
    var y = mob.y + 0.5;
    if (mob.type === 'pig') {
      this.spawnDrop(mob.x, y, mob.z, I.RAW_PORK, randInt(1, 3));
    } else if (mob.type === 'cow') {
      this.spawnDrop(mob.x, y, mob.z, I.RAW_BEEF, randInt(1, 3));
      this.spawnDrop(mob.x, y, mob.z, I.LEATHER || 154, randInt(1, 2));
    } else if (mob.type === 'sheep') {
      this.spawnDrop(mob.x, y, mob.z, B.WOOL, 1);
      this.spawnDrop(mob.x, y, mob.z, I.RAW_PORK, randInt(1, 2));
    } else if (mob.type === 'skeleton') {
      this.spawnDrop(mob.x, y, mob.z, I.ARROW || 137, randInt(1, 2));
      this.spawnDrop(mob.x, y, mob.z, I.BONE || 155, randInt(1, 2));
    } else if (mob.type === 'zombie') {
      var r = Math.random();
      if (r < 0.18) this.spawnDrop(mob.x, y, mob.z, I.IRON_INGOT, 1);
      else if (r < 0.45) this.spawnDrop(mob.x, y, mob.z, I.COAL, 1);
      else if (r < 0.65) this.spawnDrop(mob.x, y, mob.z, I.APPLE, 1);
    } else if (mob.type === 'creeper') {
      if (Math.random() < 0.6) this.spawnDrop(mob.x, y, mob.z, I.COAL, randInt(1, 2));
    }
  };

  EntityManager.prototype.damageMob = function (mob, dmg, knockDir, audio) {
    if (!mob || !mob.alive || dmg <= 0) return false;
    if (mob.hurtCooldown > 0) return false;

    mob.hp -= dmg;
    mob.hurtFlash = 1.0;
    mob.hurtCooldown = 0.25;

    if (knockDir) {
      var kx = Array.isArray(knockDir) ? knockDir[0] : (knockDir.x || 0);
      var kz = Array.isArray(knockDir) ? knockDir[2] : (knockDir.z || 0);
      var klen = Math.hypot(kx, kz);
      if (klen > 1e-4) {
        kx /= klen;
        kz /= klen;
      }
      mob.vx += kx * 6.8;
      mob.vz += kz * 6.8;
      mob.vy = Math.max(mob.vy, 5.2);
      mob.onGround = false;

      if (mob.passive) {
        mob.panicTimer = 4.2;
        mob.targetYaw = Math.atan2(kx, -kz);
      }
    } else if (mob.passive) {
      mob.panicTimer = 4.2;
      mob.targetYaw = Math.random() * TWO_PI;
    }

    callAudio(getAudio(audio, this.audio), 'playHit');

    if (mob.hp <= 0) {
      mob.hp = 0;
      mob.alive = false;
      this.spawnDeathPoof(mob.x, mob.y + mob.h * 0.5, mob.z);
      this._dropMobLoot(mob);
      var xpAmount = mob.passive ? randInt(2, 3) : 5;
      this.spawnXP(mob.x, mob.y + 0.45, mob.z, xpAmount);
    }
    return true;
  };

  EntityManager.prototype.triggerExplosion = function (world, x, y, z, radius, player, audio) {
    var rad = radius || 4.0;
    var snd = getAudio(audio, this.audio);

    if (world && typeof world.explode === 'function') {
      world.explode(x, y, z, rad, this);
    } else if (world && typeof world.setBlock === 'function' && typeof world.getBlock === 'function') {
      // Built-in crater fallback if world doesn't implement explode()
      var B = getBlocks();
      var rCeil = Math.ceil(rad);
      var r2 = rad * rad;
      var cx = Math.floor(x);
      var cy = Math.floor(y);
      var cz = Math.floor(z);
      for (var dy = -rCeil; dy <= rCeil; dy++) {
        for (var dz = -rCeil; dz <= rCeil; dz++) {
          for (var dx = -rCeil; dx <= rCeil; dx++) {
            var d2 = dx * dx + dy * dy + dz * dz;
            if (d2 > r2 * randRange(0.72, 1.05)) continue;
            var bx = cx + dx, by = cy + dy, bz = cz + dz;
            if (by <= 1) continue;
            var bid = world.getBlock(bx, by, bz);
            if (!bid || bid === B.BEDROCK || bid === B.WATER || bid === B.LAVA) continue;
            world.setBlock(bx, by, bz, B.AIR, { recordMod: true });
            if (bid === B.TNT) {
              this.spawnTNT(bx + 0.5, by + 0.1, bz + 0.5, randRange(0.55, 1.15));
            } else if (Math.random() < 0.25) {
              var dropId = bid;
              if (MC.Registry && typeof MC.Registry.getBlockInfo === 'function') {
                var info = MC.Registry.getBlockInfo(bid);
                if (info) dropId = info.drop;
              }
              if (dropId > 0) {
                this.spawnDrop(bx + 0.5, by + 0.5, bz + 0.5, dropId, 1);
              }
            }
          }
        }
      }
    }

    this.spawnExplosion(x, y, z);
    callAudio(snd, 'playExplosion');

    // Radial damage & blast knockback to player
    var dmgRad = rad * 1.65;
    var pPos = getPlayerPos(player);
    if (pPos && isPlayerTargetable(player)) {
      var pdx = pPos[0] - x;
      var pdy = (pPos[1] + 0.9) - y;
      var pdz = pPos[2] - z;
      var pDist = Math.hypot(pdx, pdy, pdz);
      if (pDist < dmgRad) {
        var falloff = 1 - pDist / dmgRad;
        var pDmg = Math.max(1, Math.round(falloff * falloff * 18));
        var invD = pDist > 0.01 ? 1 / pDist : 0;
        applyPlayerDamage(player, pDmg, [pdx * invD * 1.4, 0.8, pdz * invD * 1.4], snd, 'explosion');
      }
    }

    // Radial damage to nearby mobs
    for (var i = 0; i < this.mobs.length; i++) {
      var m = this.mobs[i];
      if (!m.alive) continue;
      var mdx = m.x - x;
      var mdy = (m.y + m.h * 0.5) - y;
      var mdz = m.z - z;
      var mDist = Math.hypot(mdx, mdy, mdz);
      if (mDist < dmgRad) {
        var mFalloff = 1 - mDist / dmgRad;
        var mDmg = Math.max(1, Math.round(mFalloff * mFalloff * 20));
        var invM = mDist > 0.01 ? 1 / mDist : 0;
        m.hurtCooldown = 0;
        this.damageMob(m, mDmg, [mdx * invM * 1.4, 0, mdz * invM * 1.4], snd);
      }
    }
  };

  EntityManager.prototype._findSurfaceY = function (world, wx, wz, startY, minY) {
    var top = Math.min(124, Math.floor(startY));
    var bot = Math.max(2, Math.floor(minY));
    for (var y = top; y >= bot; y--) {
      if (isSolidBlock(world, wx, y - 1, wz) &&
          !isSolidBlock(world, wx, y, wz) &&
          !isSolidBlock(world, wx, y + 1, wz) &&
          !isWaterBlock(world, wx, y, wz) &&
          !isLavaBlock(world, wx, y, wz) &&
          !isLavaBlock(world, wx, y - 1, wz)) {
        return y;
      }
    }
    return -1;
  };

  EntityManager.prototype._tryNaturalSpawning = function (world, playerPos, dayTime) {
    if (!world || !playerPos) return;

    var passiveCount = 0;
    var hostileCount = 0;
    for (var i = 0; i < this.mobs.length; i++) {
      if (this.mobs[i].passive) passiveCount++;
      else hostileCount++;
    }

    var B = getBlocks();
    var isNether = world.dimension === 'nether';

    // Nether spawning: Zombies & Skeletons on NETHERRACK ledges only (no passive mobs)
    if (isNether) {
      if (hostileCount < MAX_HOSTILE_MOBS) {
        var netherTypes = ['zombie', 'skeleton'];
        var netherrackId = B.NETHERRACK || 44;
        for (var nTry = 0; nTry < 8 && hostileCount < MAX_HOSTILE_MOBS; nTry++) {
          var nAngle = Math.random() * TWO_PI;
          var nDist = randRange(14, 44);
          var nx = Math.floor(playerPos[0] + Math.cos(nAngle) * nDist);
          var nz = Math.floor(playerPos[2] + Math.sin(nAngle) * nDist);
          var scanTop = Math.min(118, Math.floor(playerPos[1] + 18));
          var scanBot = Math.max(33, Math.floor(playerPos[1] - 18));
          var ny = this._findSurfaceY(world, nx, nz, scanTop, scanBot);
          if (ny < 0) continue;

          var nGround = typeof world.getBlock === 'function' ? world.getBlock(nx, ny - 1, nz) : netherrackId;
          if (nGround !== netherrackId) continue;

          var nDist3d = Math.hypot(nx + 0.5 - playerPos[0], ny - playerPos[1], nz + 0.5 - playerPos[2]);
          if (nDist3d < 14 || nDist3d > 50) continue;

          var nType = netherTypes[Math.floor(Math.random() * netherTypes.length)];
          this.spawnMob(nType, nx + 0.5, ny, nz + 0.5);
          hostileCount++;
        }
      }
      return;
    }

    var sunY = Math.sin((typeof dayTime === 'number' ? dayTime : 0.25) * TWO_PI);
    var skyScale = clamp((sunY + 0.15) / 0.35, 0.18, 1.0);

    // 1. Passive mob spawning (grassy daylit surfaces, cap 12)
    if (passiveCount < MAX_PASSIVE_MOBS && sunY > -0.05) {
      for (var pTry = 0; pTry < 4 && passiveCount < MAX_PASSIVE_MOBS; pTry++) {
        var pAngle = Math.random() * TWO_PI;
        var pDist = randRange(14, 42);
        var px = Math.floor(playerPos[0] + Math.cos(pAngle) * pDist);
        var pz = Math.floor(playerPos[2] + Math.sin(pAngle) * pDist);
        var py = this._findSurfaceY(world, px, pz, Math.min(120, playerPos[1] + 24), Math.max(2, playerPos[1] - 20));
        if (py < 0) continue;

        var groundId = typeof world.getBlock === 'function' ? world.getBlock(px, py - 1, pz) : B.GRASS;
        if (groundId !== B.GRASS) continue;
        if (sampleSkyLight(world, px, py, pz) < 9) continue;

        var pType = PASSIVE_TYPES[Math.floor(Math.random() * PASSIVE_TYPES.length)];
        this.spawnMob(pType, px + 0.5, py, pz + 0.5);
        passiveCount++;
      }
    }

    // 2. Hostile mob spawning (dark surface at night OR dark caves, 18..48 blocks away, cap 12)
    if (hostileCount < MAX_HOSTILE_MOBS) {
      for (var hTry = 0; hTry < 6 && hostileCount < MAX_HOSTILE_MOBS; hTry++) {
        var hAngle = Math.random() * TWO_PI;
        var hDist = randRange(18, 48);
        var hx = Math.floor(playerPos[0] + Math.cos(hAngle) * hDist);
        var hz = Math.floor(playerPos[2] + Math.sin(hAngle) * hDist);

        // Alternate between surface scan and underground cave scan
        var hy;
        if (hTry % 2 === 0) {
          hy = this._findSurfaceY(world, hx, hz, Math.min(120, playerPos[1] + 24), Math.max(4, playerPos[1] - 24));
        } else {
          var caveStart = Math.max(8, Math.floor(playerPos[1] - randRange(4, 22)));
          hy = this._findSurfaceY(world, hx, hz, caveStart, Math.max(4, caveStart - 16));
        }
        if (hy < 0) continue;

        var dist3d = Math.hypot(hx + 0.5 - playerPos[0], hy - playerPos[1], hz + 0.5 - playerPos[2]);
        if (dist3d < 18 || dist3d > 52) continue;

        var skyL = sampleSkyLight(world, hx, hy, hz);
        var blkL = sampleBlockLight(world, hx, hy, hz);
        var effectiveLight = Math.max(Math.round(skyL * skyScale), blkL);
        if (effectiveLight > 7) continue;

        var hType = HOSTILE_TYPES[Math.floor(Math.random() * HOSTILE_TYPES.length)];
        this.spawnMob(hType, hx + 0.5, hy, hz + 0.5);
        hostileCount++;
      }
    }
  };

  EntityManager.prototype._updateMobs = function (dt, world, player, playerPos, dayTime, audio) {
    var isNether = !!(world && world.dimension === 'nether');
    var sunY = Math.sin((typeof dayTime === 'number' ? dayTime : 0.25) * TWO_PI);
    var isBrightDay = !isNether && sunY > 0.15;
    var targetable = playerPos && isPlayerTargetable(player);

    for (var i = this.mobs.length - 1; i >= 0; i--) {
      var m = this.mobs[i];
      if (!m.alive || m.y < -16) {
        this.mobs.splice(i, 1);
        continue;
      }

      // Despawn >64 blocks from player
      var distToPlayer = Infinity;
      var pdx = 0, pdy = 0, pdz = 0;
      if (playerPos) {
        pdx = playerPos[0] - m.x;
        pdy = playerPos[1] - m.y;
        pdz = playerPos[2] - m.z;
        distToPlayer = Math.hypot(pdx, pdy, pdz);
        if (distToPlayer > 64) {
          this.mobs.splice(i, 1);
          continue;
        }
      }

      if (m.hurtFlash > 0) m.hurtFlash = Math.max(0, m.hurtFlash - dt * 3.0);
      if (m.hurtCooldown > 0) m.hurtCooldown = Math.max(0, m.hurtCooldown - dt);
      if (m.attackCooldown > 0) m.attackCooldown = Math.max(0, m.attackCooldown - dt);
      if (m.panicTimer > 0) m.panicTimer = Math.max(0, m.panicTimer - dt);
      if (m.grazeTimer > 0) m.grazeTimer = Math.max(0, m.grazeTimer - dt);
      if (m.shootCooldown > 0) m.shootCooldown = Math.max(0, m.shootCooldown - dt);

      // Water / Lava checks
      m.wasInWater = m.inWater;
      m.inWater = isWaterBlock(world, m.x, m.y + 0.35, m.z);
      if (m.inWater && !m.wasInWater && m.vy < -2.5) {
        this.spawnSplash(m.x, m.y + 0.4, m.z);
      }

      var inLava = isLavaBlock(world, m.x, m.y + 0.2, m.z);
      if (inLava) {
        m.fireTimer = Math.max(m.fireTimer, 3.0);
      }

      // Daylight burning for Zombies & Skeletons when skyLight >= 13 and daytime!
      if (m.burnsInDay && isBrightDay && !m.inWater) {
        var skyL = sampleSkyLight(world, m.x, m.y + m.h * 0.75, m.z);
        if (skyL >= 13) {
          m.fireTimer = Math.max(m.fireTimer, 1.5);
        }
      }
      if (m.inWater) m.fireTimer = 0;

      if (m.fireTimer > 0) {
        m.fireTimer = Math.max(0, m.fireTimer - dt);
        m.fireDmgTimer += dt;
        if (Math.random() < dt * 10) {
          this.spawnTorchFlame(m.x + randRange(-m.hw, m.hw), m.y + randRange(0.4, m.h), m.z + randRange(-m.hw, m.hw));
        }
        if (m.fireDmgTimer >= 0.85) {
          m.fireDmgTimer = 0;
          this.damageMob(m, inLava ? 4 : 2, null, audio);
          if (!m.alive) {
            this.mobs.splice(i, 1);
            continue;
          }
        }
      }

      // AI Decision
      var desiredSpeed = 0;
      m.headPitch *= Math.max(0, 1 - dt * 5);

      if (m.passive) {
        if (m.panicTimer > 0) {
          desiredSpeed = m.fleeSpeed;
          m.aiTimer -= dt;
          if (m.aiTimer <= 0) {
            m.aiTimer = randRange(0.4, 0.9);
            m.targetYaw += randRange(-1.1, 1.1);
          }
        } else {
          m.aiTimer -= dt;
          if (m.aiTimer <= 0) {
            if (Math.random() < 0.35) {
              m.wanderMoving = false;
              m.grazeTimer = randRange(1.5, 3.2);
              m.aiTimer = m.grazeTimer;
            } else {
              m.wanderMoving = Math.random() < 0.72;
              m.targetYaw = Math.random() * TWO_PI;
              m.aiTimer = randRange(1.8, 4.5);
            }
          }
          if (m.grazeTimer > 0) {
            m.headPitch = -0.55;
            desiredSpeed = 0;
          } else if (m.wanderMoving) {
            desiredSpeed = m.speed * 0.72;
          }
        }
      } else {
        // Hostile mob AI
        var aggro = targetable && distToPlayer <= m.chaseDist;

        if (m.type === 'creeper') {
          if (m.fusing) {
            if (!targetable || distToPlayer > 5.5) {
              // Player escaped > 5.5 blocks -> cancel fuse!
              m.fusing = false;
              m.fuseTimer = 0;
            } else {
              m.targetYaw = Math.atan2(pdx, -pdz);
              desiredSpeed = 0;
              m.fuseTimer += dt;
              if (m.fuseTimer >= m.fuseDuration) {
                m.alive = false;
                this.mobs.splice(i, 1);
                this.triggerExplosion(world, m.x, m.y + 0.85, m.z, 3.5, player, audio);
                continue;
              }
            }
          } else if (aggro) {
            m.targetYaw = Math.atan2(pdx, -pdz);
            if (distToPlayer <= 3.0) {
              m.fusing = true;
              m.fuseTimer = 0;
              callAudio(audio, 'playFuse');
            } else {
              desiredSpeed = m.speed;
            }
          } else {
            m.aiTimer -= dt;
            if (m.aiTimer <= 0) {
              m.wanderMoving = Math.random() < 0.6;
              m.targetYaw = Math.random() * TWO_PI;
              m.aiTimer = randRange(2.0, 4.5);
            }
            desiredSpeed = m.wanderMoving ? m.speed * 0.55 : 0;
          }
        } else if (m.type === 'zombie') {
          if (aggro) {
            m.targetYaw = Math.atan2(pdx, -pdz);
            desiredSpeed = distToPlayer > 1.0 ? m.speed : 0;
            if (distToPlayer <= 1.75 && m.attackCooldown <= 0) {
              m.attackCooldown = 1.05;
              var zInv = distToPlayer > 0.01 ? 1 / distToPlayer : 0;
              applyPlayerDamage(player, m.attackDmg, [pdx * zInv, 0, pdz * zInv], audio);
            }
          } else {
            m.aiTimer -= dt;
            if (m.aiTimer <= 0) {
              m.wanderMoving = Math.random() < 0.65;
              m.targetYaw = Math.random() * TWO_PI;
              m.aiTimer = randRange(2.0, 4.5);
            }
            desiredSpeed = m.wanderMoving ? m.speed * 0.55 : 0;
          }
        } else if (m.type === 'skeleton') {
          if (aggro) {
            m.targetYaw = Math.atan2(pdx, -pdz);
            var hDist = Math.hypot(pdx, pdz);
            m.headPitch = clamp(Math.atan2(pdy + 0.4, Math.max(0.5, hDist)), -0.7, 0.7);
            if (distToPlayer > 10.0) {
              desiredSpeed = m.speed;
            } else {
              // Strafe slightly while firing arrows at <= 10 blocks
              desiredSpeed = m.speed * 0.35;
              m.aiTimer -= dt;
              if (m.aiTimer <= 0) {
                m.strafeDir = -m.strafeDir;
                m.aiTimer = randRange(1.4, 2.8);
              }
              if (m.shootCooldown <= 0) {
                m.shootCooldown = 1.85;
                var aimX = pdx;
                var aimY = (pdy + 1.0) - 1.45 + hDist * 0.08;
                var aimZ = pdz;
                var aimLen = Math.hypot(aimX, aimY, aimZ) || 1;
                var arrowSpd = 22.0;
                this.spawnArrow(
                  m.x + Math.sin(m.yaw) * 0.45,
                  m.y + 1.45,
                  m.z - Math.cos(m.yaw) * 0.45,
                  (aimX / aimLen) * arrowSpd,
                  (aimY / aimLen) * arrowSpd,
                  (aimZ / aimLen) * arrowSpd,
                  'skeleton',
                  m.attackDmg
                );
                callAudio(audio, 'playBow');
              }
            }
          } else {
            m.aiTimer -= dt;
            if (m.aiTimer <= 0) {
              m.wanderMoving = Math.random() < 0.6;
              m.targetYaw = Math.random() * TWO_PI;
              m.aiTimer = randRange(2.0, 4.5);
            }
            desiredSpeed = m.wanderMoving ? m.speed * 0.55 : 0;
          }
        }
      }

      // Smooth turn toward targetYaw
      m.yaw = lerpAngle(m.yaw, m.targetYaw, dt * 8.0);

      // Compute desired horizontal velocity
      var moveYaw = m.yaw;
      if (m.type === 'skeleton' && targetable && distToPlayer <= 10.0) {
        moveYaw = m.yaw + HALF_PI * m.strafeDir;
      }
      var dirX = Math.sin(moveYaw);
      var dirZ = -Math.cos(moveYaw);

      // Avoid wandering straight into lava
      if (m.passive && desiredSpeed > 0 && isLavaBlock(world, m.x + dirX * 1.1, m.y - 0.5, m.z + dirZ * 1.1)) {
        m.targetYaw += Math.PI * 0.75;
        desiredSpeed = 0;
      }

      var accel = m.onGround ? 12.0 : 4.0;
      var waterMul = m.inWater ? 0.58 : 1.0;
      m.vx += (dirX * desiredSpeed * waterMul - m.vx) * Math.min(1, accel * dt);
      m.vz += (dirZ * desiredSpeed * waterMul - m.vz) * Math.min(1, accel * dt);

      // Gravity & Water swimming
      if (m.inWater) {
        m.vy += 15.0 * dt;
        if (m.vy > 3.2) m.vy = 3.2;
        m.vx *= Math.max(0, 1 - 1.5 * dt);
        m.vz *= Math.max(0, 1 - 1.5 * dt);
      } else {
        m.vy = Math.max(TERMINAL_VEL, m.vy - GRAVITY * dt);
      }

      var blocked = moveAABB(world, m, dt, true);
      if (blocked && m.passive && m.panicTimer <= 0) {
        m.targetYaw += randRange(1.2, 2.6);
      }

      // Update limb animation phase
      var hSpd = Math.hypot(m.vx, m.vz);
      if (hSpd > 0.15) {
        m.walkPhase += hSpd * dt * 2.9;
        m.walkAmp = Math.min(1, m.walkAmp + dt * 6);
      } else {
        m.walkAmp = Math.max(0, m.walkAmp - dt * 5);
      }
    }
  };

  EntityManager.prototype._updateDrops = function (dt, world, player, playerPos, audio) {
    for (var i = this.drops.length - 1; i >= 0; i--) {
      var d = this.drops[i];
      if (!d.alive) {
        this.drops.splice(i, 1);
        continue;
      }

      d.age += dt;
      d.spin += dt * 2.2;
      if (d.pickupDelay > 0) d.pickupDelay = Math.max(0, d.pickupDelay - dt);
      if (d.age >= d.maxAge || d.y < -16) {
        this.drops.splice(i, 1);
        continue;
      }

      // Magnetic pickup toward player within 2.0 blocks
      var magnetized = false;
      if (playerPos && d.pickupDelay <= 0) {
        var tx = playerPos[0];
        var ty = playerPos[1] + 0.9;
        var tz = playerPos[2];
        var dx = tx - d.x;
        var dy = ty - d.y;
        var dz = tz - d.z;
        var dist = Math.hypot(dx, dy, dz);

        if (dist <= 2.0) {
          magnetized = true;
          var pull = 12.0 + (2.0 - dist) * 14.0;
          var inv = dist > 0.001 ? 1 / dist : 0;
          d.vx += (dx * inv * pull - d.vx) * Math.min(1, dt * 10);
          d.vy += (dy * inv * pull - d.vy) * Math.min(1, dt * 10);
          d.vz += (dz * inv * pull - d.vz) * Math.min(1, dt * 10);

          if (dist <= 0.78) {
            var added = addToPlayerInventory(player, d.itemId, d.count);
            if (added > 0) {
              d.count -= added;
              callAudio(audio, 'playPickup');
              if (d.count <= 0) {
                d.alive = false;
                this.drops.splice(i, 1);
                continue;
              }
            }
          }
        }
      }

      if (!magnetized) {
        if (isWaterBlock(world, d.x, d.y + 0.1, d.z)) {
          d.vy = Math.min(2.2, d.vy + 12.0 * dt);
        } else {
          d.vy = Math.max(TERMINAL_VEL, d.vy - GRAVITY * 0.85 * dt);
        }
        var drag = d.onGround ? 8.5 : 1.4;
        d.vx *= Math.max(0, 1 - drag * dt);
        d.vz *= Math.max(0, 1 - drag * dt);
      }

      moveAABB(world, d, dt, false);
    }

    // Merge nearby identical drops to keep clutter low
    for (var a = 0; a < this.drops.length; a++) {
      var da = this.drops[a];
      if (!da.alive || da.count >= 64) continue;
      for (var b = a + 1; b < this.drops.length; b++) {
        var db = this.drops[b];
        if (!db.alive || db.itemId !== da.itemId || db.count >= 64) continue;
        var md = Math.hypot(da.x - db.x, da.y - db.y, da.z - db.z);
        if (md < 0.85) {
          var move = Math.min(db.count, 64 - da.count);
          da.count += move;
          db.count -= move;
          if (db.count <= 0) db.alive = false;
        }
      }
    }
    for (var r = this.drops.length - 1; r >= 0; r--) {
      if (!this.drops[r].alive) this.drops.splice(r, 1);
    }
  };

  EntityManager.prototype._updateTNTs = function (dt, world, player, audio) {
    for (var i = this.tnts.length - 1; i >= 0; i--) {
      var t = this.tnts[i];
      if (!t.alive) {
        this.tnts.splice(i, 1);
        continue;
      }

      t.fuse -= dt;
      t.smokeTimer += dt;
      if (t.smokeTimer >= 0.08) {
        t.smokeTimer = 0;
        this._spawnSmokePuff(t.x, t.y + 1.0, t.z);
      }

      t.vy = Math.max(TERMINAL_VEL, t.vy - GRAVITY * dt);
      var drag = t.onGround ? 9.0 : 0.8;
      t.vx *= Math.max(0, 1 - drag * dt);
      t.vz *= Math.max(0, 1 - drag * dt);
      moveAABB(world, t, dt, false);

      if (t.fuse <= 0) {
        t.alive = false;
        this.tnts.splice(i, 1);
        this.triggerExplosion(world, t.x, t.y + 0.49, t.z, 4.2, player, audio);
      }
    }
  };

  EntityManager.prototype._updateXPOrbs = function (dt, world, player, playerPos, audio) {
    for (var i = this.xpOrbs.length - 1; i >= 0; i--) {
      var orb = this.xpOrbs[i];
      if (!orb.alive) {
        this.xpOrbs.splice(i, 1);
        continue;
      }

      orb.age += dt;
      orb.spin += dt * 3.2;
      if (orb.pickupDelay > 0) orb.pickupDelay = Math.max(0, orb.pickupDelay - dt);
      if (orb.age >= orb.maxAge || orb.y < -16) {
        this.xpOrbs.splice(i, 1);
        continue;
      }

      var magnetized = false;
      if (playerPos && player && !player.dead && orb.pickupDelay <= 0) {
        var tx = playerPos[0];
        var ty = playerPos[1] + 0.9;
        var tz = playerPos[2];
        var dx = tx - orb.x;
        var dy = ty - orb.y;
        var dz = tz - orb.z;
        var dist = Math.hypot(dx, dy, dz);

        // Strong magnetic pull within 5.0 blocks
        if (dist <= 5.0) {
          magnetized = true;
          var pull = 9.0 + (5.0 - dist) * 4.5;
          var inv = dist > 0.001 ? 1 / dist : 0;
          orb.vx += (dx * inv * pull - orb.vx) * Math.min(1, dt * 11.0);
          orb.vy += (dy * inv * pull - orb.vy) * Math.min(1, dt * 11.0);
          orb.vz += (dz * inv * pull - orb.vz) * Math.min(1, dt * 11.0);

          if (dist <= 0.85) {
            var xpRes = null;
            if (typeof player.addXP === 'function') {
              xpRes = player.addXP(orb.amount, audio);
            } else {
              var lvl = typeof player.xpLevel === 'number' ? player.xpLevel : 0;
              var prog = typeof player.xpProgress === 'number' ? player.xpProgress : 0;
              var need = 7 + lvl * 2;
              var cur = prog * need + orb.amount;
              var leveledUp = false;
              while (cur >= need) {
                cur -= need;
                lvl++;
                need = 7 + lvl * 2;
                leveledUp = true;
              }
              player.xpLevel = lvl;
              player.xpProgress = clamp(cur / need, 0, 0.9999);
              xpRes = { leveledUp: leveledUp, level: lvl, progress: player.xpProgress };
            }
            callAudio(audio, 'playXpOrb');
            if (xpRes && xpRes.leveledUp) {
              callAudio(audio, 'playLevelUp');
            }
            orb.alive = false;
            this.xpOrbs.splice(i, 1);
            continue;
          }
        }
      }

      if (!magnetized) {
        if (isWaterBlock(world, orb.x, orb.y + 0.1, orb.z)) {
          orb.vy = Math.min(2.2, orb.vy + 10.0 * dt);
        } else {
          orb.vy = Math.max(TERMINAL_VEL, orb.vy - GRAVITY * 0.78 * dt);
        }
        var drag = orb.onGround ? 6.5 : 1.1;
        orb.vx *= Math.max(0, 1 - drag * dt);
        orb.vz *= Math.max(0, 1 - drag * dt);
      }

      var prevVy = orb.vy;
      moveAABB(world, orb, dt, false);
      if (!magnetized && orb.onGround && prevVy < -2.2) {
        orb.vy = Math.min(4.2, -prevVy * 0.45);
        orb.onGround = false;
      }
    }
  };

  EntityManager.prototype._updateArrows = function (dt, world, player, playerPos, audio) {
    for (var i = this.arrows.length - 1; i >= 0; i--) {
      var a = this.arrows[i];
      a.age += dt;
      if (!a.alive || a.age >= a.maxAge || a.y < -16) {
        this.arrows.splice(i, 1);
        continue;
      }

      if (a.stuck) continue;

      a.vy -= 14.0 * dt;
      var moveX = a.vx * dt;
      var moveY = a.vy * dt;
      var moveZ = a.vz * dt;
      var moveDist = Math.hypot(moveX, moveY, moveZ);
      var steps = Math.max(1, Math.min(12, Math.ceil(moveDist / 0.25)));
      var sx = moveX / steps;
      var sy = moveY / steps;
      var sz = moveZ / steps;
      var isPlayerArrow = (a.owner === 'player' || !!a.fromPlayer);
      var removed = false;

      for (var st = 0; st < steps; st++) {
        var nx = a.x + sx;
        var ny = a.y + sy;
        var nz = a.z + sz;

        // Hit player (hostile arrow)
        if (!isPlayerArrow && playerPos && isPlayerTargetable(player)) {
          if (Math.abs(nx - playerPos[0]) < 0.48 &&
              Math.abs(nz - playerPos[2]) < 0.48 &&
              ny >= playerPos[1] && ny <= playerPos[1] + 1.85) {
            var spd = Math.hypot(a.vx, a.vz) || 1;
            applyPlayerDamage(player, a.damage, [a.vx / spd, 0, a.vz / spd], audio, 'arrow');
            this._spawnArrowHitParticles(nx, ny, nz);
            a.alive = false;
            this.arrows.splice(i, 1);
            removed = true;
            break;
          }
        }

        // Hit mob (player-fired arrow)
        if (isPlayerArrow) {
          var hitMob = false;
          for (var mIdx = 0; mIdx < this.mobs.length; mIdx++) {
            var m = this.mobs[mIdx];
            if (!m.alive) continue;
            if (Math.abs(nx - m.x) < m.hw + 0.16 &&
                Math.abs(nz - m.z) < m.hw + 0.16 &&
                ny >= m.y - 0.05 && ny <= m.y + m.h + 0.1) {
              var mSpd = Math.hypot(a.vx, a.vz) || 1;
              this.damageMob(m, a.damage, [a.vx / mSpd, 0, a.vz / mSpd], audio);
              this._spawnArrowHitParticles(nx, ny, nz);
              a.alive = false;
              this.arrows.splice(i, 1);
              hitMob = true;
              removed = true;
              break;
            }
          }
          if (hitMob) break;
        }

        // Hit solid block -> stick briefly
        if (isSolidBlock(world, nx, ny, nz)) {
          a.stuck = true;
          a.age = Math.max(a.age, a.maxAge - 3.0);
          break;
        }

        a.x = nx;
        a.y = ny;
        a.z = nz;
      }

      if (removed) continue;
    }
  };

  EntityManager.prototype._updateAmbientParticles = function (dt, world, playerPos) {
    if (!world || !playerPos || typeof world.getBlock !== 'function') return;
    this._ambientTimer -= dt;
    if (this._ambientTimer > 0) return;
    this._ambientTimer = 0.12;

    var B = getBlocks();
    var torchId = B.TORCH || 32;
    var fireId = B.FIRE || 54;
    var portalId = B.PORTAL || 46;
    var px = Math.floor(playerPos[0]);
    var py = Math.floor(playerPos[1]);
    var pz = Math.floor(playerPos[2]);

    for (var probe = 0; probe < 36; probe++) {
      var bx = px + randInt(-9, 9);
      var by = clamp(py + randInt(-4, 6), 1, 126);
      var bz = pz + randInt(-9, 9);
      if (typeof world.getChunk === 'function' && !world.getChunk(bx >> 4, bz >> 4)) continue;
      var bid = world.getBlock(bx, by, bz);
      if (bid === torchId) {
        this.spawnTorchFlame(bx + 0.5, by + 0.72, bz + 0.5);
      } else if (bid === fireId) {
        this.spawnTorchFlame(bx + randRange(0.2, 0.8), by + randRange(0.25, 0.7), bz + randRange(0.2, 0.8));
      } else if (bid === portalId) {
        this.spawnPortalParticle(bx + randRange(0.15, 0.85), by + randRange(0.1, 0.9), bz + randRange(0.15, 0.85));
      }
    }
  };

  EntityManager.prototype._updateParticles = function (dt, world) {
    for (var i = this.particles.length - 1; i >= 0; i--) {
      var p = this.particles[i];
      p.age += dt;
      if (p.age >= p.maxAge) {
        this.particles.splice(i, 1);
        continue;
      }
      if (p.drag) {
        var dMul = Math.max(0, 1 - p.drag * dt);
        p.vx *= dMul;
        p.vy *= dMul;
        p.vz *= dMul;
      }
      p.vy -= (p.gravity || 0) * dt;
      var nx = p.x + p.vx * dt;
      var ny = p.y + p.vy * dt;
      var nz = p.z + p.vz * dt;

      if (p.bounce && p.vy < 0 && isSolidBlock(world, nx, ny - p.size * 0.5, nz)) {
        ny = Math.floor(ny - p.size * 0.5) + 1.0 + p.size * 0.5;
        p.vy = -p.vy * p.bounce;
        p.vx *= 0.6;
        p.vz *= 0.6;
      }

      p.x = nx;
      p.y = ny;
      p.z = nz;
      p.rotY += (p.spin || 0) * dt;
    }
  };

  EntityManager.prototype.update = function (dt, world, player, dayTime, audio) {
    var clampedDt = clamp(typeof dt === 'number' && isFinite(dt) ? dt : 0.016, 0, 0.1);
    var activeWorld = world || this.world;
    if (world) this.world = world;
    var activeAudio = getAudio(audio, this.audio);
    var playerPos = getPlayerPos(player);

    this._time += clampedDt;

    // Periodic natural mob spawning
    this._spawnTimer -= clampedDt;
    if (this._spawnTimer <= 0) {
      this._spawnTimer = 2.6;
      this._tryNaturalSpawning(activeWorld, playerPos, dayTime);
    }

    this._updateMobs(clampedDt, activeWorld, player, playerPos, dayTime, activeAudio);
    this._updateDrops(clampedDt, activeWorld, player, playerPos, activeAudio);
    this._updateXPOrbs(clampedDt, activeWorld, player, playerPos, activeAudio);
    this._updateTNTs(clampedDt, activeWorld, player, activeAudio);
    this._updateArrows(clampedDt, activeWorld, player, playerPos, activeAudio);
    this._updateAmbientParticles(clampedDt, activeWorld, playerPos);
    this._updateParticles(clampedDt, activeWorld);

    this.boxes = this.getRenderBoxes(activeWorld);
    return this.boxes;
  };

  EntityManager.prototype._emitMobBoxes = function (out, m, world) {
    var light = samplePackedLight(world, m.x, m.y + m.h * 0.5, m.z);
    var flash = m.hurtFlash;
    var bodyRotY = -m.yaw;
    var legSwing = Math.sin(m.walkPhase) * 0.68 * m.walkAmp;
    var scale = 1.0;

    if (m.type === 'pig') {
      var pink = [0.94, 0.64, 0.68, 1];
      var pinkDark = [0.85, 0.54, 0.58, 1];
      var snout = [0.96, 0.70, 0.73, 1];
      var eyeW = [0.98, 0.98, 0.98, 1];
      var eyeB = [0.10, 0.10, 0.12, 1];
      // Body
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, 0, 0.54, 0, 0, 0, 0, 0.62, 0.48, 0.94, 0, 0, pink, light, flash);
      // Head + snout + eyes
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, 0, 0.66, -0.45, 0, 0, -0.20, 0.48, 0.46, 0.46, m.headPitch, 0, pink, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, 0, 0.66, -0.45, 0, -0.07, -0.45, 0.24, 0.16, 0.09, m.headPitch, 0, snout, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, 0, 0.66, -0.45, -0.06, -0.07, -0.50, 0.05, 0.06, 0.03, m.headPitch, 0, pinkDark, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, 0, 0.66, -0.45,  0.06, -0.07, -0.50, 0.05, 0.06, 0.03, m.headPitch, 0, pinkDark, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, 0, 0.66, -0.45, -0.15, 0.05, -0.44, 0.09, 0.07, 0.03, m.headPitch, 0, eyeW, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, 0, 0.66, -0.45,  0.15, 0.05, -0.44, 0.09, 0.07, 0.03, m.headPitch, 0, eyeW, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, 0, 0.66, -0.45, -0.18, 0.05, -0.455, 0.045, 0.06, 0.02, m.headPitch, 0, eyeB, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, 0, 0.66, -0.45,  0.18, 0.05, -0.455, 0.045, 0.06, 0.02, m.headPitch, 0, eyeB, light, flash);
      // 4 swinging legs
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, -0.20, 0.34, -0.32, 0, -0.17, 0, 0.19, 0.34, 0.19,  legSwing, 0, pinkDark, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1,  0.20, 0.34, -0.32, 0, -0.17, 0, 0.19, 0.34, 0.19, -legSwing, 0, pinkDark, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, -0.20, 0.34,  0.32, 0, -0.17, 0, 0.19, 0.34, 0.19, -legSwing, 0, pinkDark, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1,  0.20, 0.34,  0.32, 0, -0.17, 0, 0.19, 0.34, 0.19,  legSwing, 0, pinkDark, light, flash);
      return;
    }

    if (m.type === 'cow') {
      var brown = [0.36, 0.24, 0.16, 1];
      var brownDark = [0.26, 0.17, 0.11, 1];
      var patch = [0.88, 0.87, 0.84, 1];
      var horn = [0.76, 0.74, 0.68, 1];
      var muzzle = [0.72, 0.60, 0.56, 1];
      var cowEye = [0.08, 0.08, 0.10, 1];
      // Body + white cow patches
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, 0, 0.86, 0, 0, 0, 0, 0.72, 0.62, 1.12, 0, 0, brown, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, 0, 0.86, 0, 0.14, 0.12, -0.16, 0.46, 0.34, 0.42, 0, 0, patch, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, 0, 0.86, 0, -0.16, -0.04, 0.24, 0.44, 0.32, 0.38, 0, 0, patch, light, flash);
      // Head + horns + muzzle + eyes
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, 0, 1.06, -0.56, 0, 0, -0.18, 0.48, 0.48, 0.38, m.headPitch, 0, brown, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, 0, 1.06, -0.56, -0.26, 0.22, -0.14, 0.08, 0.20, 0.08, m.headPitch, 0, horn, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, 0, 1.06, -0.56,  0.26, 0.22, -0.14, 0.08, 0.20, 0.08, m.headPitch, 0, horn, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, 0, 1.06, -0.56, 0, -0.10, -0.38, 0.34, 0.18, 0.06, m.headPitch, 0, muzzle, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, 0, 1.06, -0.56, -0.16, 0.06, -0.38, 0.07, 0.07, 0.03, m.headPitch, 0, cowEye, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, 0, 1.06, -0.56,  0.16, 0.06, -0.38, 0.07, 0.07, 0.03, m.headPitch, 0, cowEye, light, flash);
      // 4 legs
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, -0.24, 0.58, -0.38, 0, -0.29, 0, 0.20, 0.58, 0.20,  legSwing, 0, brownDark, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1,  0.24, 0.58, -0.38, 0, -0.29, 0, 0.20, 0.58, 0.20, -legSwing, 0, brownDark, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, -0.24, 0.58,  0.38, 0, -0.29, 0, 0.20, 0.58, 0.20, -legSwing, 0, brownDark, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1,  0.24, 0.58,  0.38, 0, -0.29, 0, 0.20, 0.58, 0.20,  legSwing, 0, brownDark, light, flash);
      return;
    }

    if (m.type === 'sheep') {
      var wool = [0.95, 0.94, 0.89, 1];
      var woolShadow = [0.87, 0.86, 0.80, 1];
      var face = [0.46, 0.37, 0.32, 1];
      var sLeg = [0.42, 0.34, 0.29, 1];
      var sEye = [0.10, 0.10, 0.12, 1];
      // Fluffy wool torso
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, 0, 0.82, 0, 0, 0, 0, 0.72, 0.62, 1.02, 0, 0, wool, light, flash);
      // Wool crown + dark face + eyes
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, 0, 1.02, -0.48, 0, 0.04, -0.14, 0.46, 0.44, 0.38, m.headPitch, 0, woolShadow, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, 0, 1.02, -0.48, 0, -0.02, -0.34, 0.34, 0.34, 0.18, m.headPitch, 0, face, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, 0, 1.02, -0.48, -0.10, 0.04, -0.44, 0.06, 0.06, 0.03, m.headPitch, 0, sEye, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, 0, 1.02, -0.48,  0.10, 0.04, -0.44, 0.06, 0.06, 0.03, m.headPitch, 0, sEye, light, flash);
      // 4 dark legs
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, -0.20, 0.54, -0.32, 0, -0.27, 0, 0.17, 0.54, 0.17,  legSwing, 0, sLeg, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1,  0.20, 0.54, -0.32, 0, -0.27, 0, 0.17, 0.54, 0.17, -legSwing, 0, sLeg, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, -0.20, 0.54,  0.32, 0, -0.27, 0, 0.17, 0.54, 0.17, -legSwing, 0, sLeg, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1,  0.20, 0.54,  0.32, 0, -0.27, 0, 0.17, 0.54, 0.17,  legSwing, 0, sLeg, light, flash);
      return;
    }

    if (m.type === 'zombie') {
      var zSkin = [0.34, 0.58, 0.28, 1];
      var zEye = [0.08, 0.14, 0.08, 1];
      var zShirt = [0.16, 0.56, 0.62, 1];
      var zPants = [0.28, 0.22, 0.52, 1];
      var armPitch = HALF_PI - 0.12 + Math.sin(this._time * 3.0 + m.id) * 0.08;
      // Head + sunken eyes
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, 0, 1.42, 0, 0, 0.23, 0, 0.46, 0.46, 0.46, m.headPitch, 0, zSkin, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, 0, 1.42, 0, -0.11, 0.25, -0.235, 0.10, 0.06, 0.03, m.headPitch, 0, zEye, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, 0, 1.42, 0,  0.11, 0.25, -0.235, 0.10, 0.06, 0.03, m.headPitch, 0, zEye, light, flash);
      // Blue shirt torso
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, 0, 1.07, 0, 0, 0, 0, 0.48, 0.70, 0.26, 0, 0, zShirt, light, flash);
      // Outstretched green arms
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, -0.34, 1.32, 0, 0, -0.30, 0, 0.20, 0.66, 0.20, armPitch + legSwing * 0.18, 0, zSkin, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1,  0.34, 1.32, 0, 0, -0.30, 0, 0.20, 0.66, 0.20, armPitch - legSwing * 0.18, 0, zSkin, light, flash);
      // Purple pants legs
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, -0.12, 0.72, 0, 0, -0.36, 0, 0.22, 0.72, 0.22,  legSwing, 0, zPants, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1,  0.12, 0.72, 0, 0, -0.36, 0, 0.22, 0.72, 0.22, -legSwing, 0, zPants, light, flash);
      return;
    }

    if (m.type === 'creeper') {
      var whiteBlink = false;
      if (m.fusing) {
        var prog = clamp(m.fuseTimer / m.fuseDuration, 0, 1);
        scale = 1.0 + prog * prog * 0.26;
        whiteBlink = Math.sin(prog * prog * 46.0 + prog * 18.0) > 0;
      }
      var cLight = whiteBlink ? 255 : light;
      var cFlash = whiteBlink ? 0 : flash;
      var cGreen = whiteBlink ? [1.0, 1.0, 1.0, 1] : [0.24, 0.68, 0.22, 1];
      var cMottle = whiteBlink ? [1.0, 1.0, 1.0, 1] : [0.16, 0.50, 0.16, 1];
      var cDark = whiteBlink ? [0.92, 0.92, 0.92, 1] : [0.06, 0.10, 0.06, 1];

      // Iconic tall narrow body + mottling
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, 0, 0.80, 0, 0, 0, 0, 0.46, 0.80, 0.30, 0, 0, cGreen, cLight, cFlash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, 0, 0.80, 0, 0.10, 0.14, -0.155, 0.16, 0.22, 0.02, 0, 0, cMottle, cLight, cFlash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, 0, 0.80, 0, -0.11, -0.12, -0.155, 0.18, 0.24, 0.02, 0, 0, cMottle, cLight, cFlash);
      // Square head + sad Creeper face
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, 0, 1.20, 0, 0, 0.24, 0, 0.48, 0.48, 0.48, m.headPitch, 0, cGreen, cLight, cFlash);
      // Eyes
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, 0, 1.20, 0, -0.11, 0.29, -0.245, 0.11, 0.11, 0.03, m.headPitch, 0, cDark, cLight, cFlash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, 0, 1.20, 0,  0.11, 0.29, -0.245, 0.11, 0.11, 0.03, m.headPitch, 0, cDark, cLight, cFlash);
      // Sad mouth (center bridge + two downturned side corners)
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, 0, 1.20, 0, 0, 0.17, -0.245, 0.14, 0.12, 0.03, m.headPitch, 0, cDark, cLight, cFlash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, 0, 1.20, 0, -0.10, 0.11, -0.245, 0.07, 0.13, 0.03, m.headPitch, 0, cDark, cLight, cFlash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, 0, 1.20, 0,  0.10, 0.11, -0.245, 0.07, 0.13, 0.03, m.headPitch, 0, cDark, cLight, cFlash);
      // 4 stubby feet (2 front, 2 back)
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, -0.13, 0.40, -0.20, 0, -0.20, 0, 0.22, 0.40, 0.22,  legSwing, 0, cMottle, cLight, cFlash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale,  0.13, 0.40, -0.20, 0, -0.20, 0, 0.22, 0.40, 0.22, -legSwing, 0, cMottle, cLight, cFlash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale, -0.13, 0.40,  0.20, 0, -0.20, 0, 0.22, 0.40, 0.22, -legSwing, 0, cMottle, cLight, cFlash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, scale,  0.13, 0.40,  0.20, 0, -0.20, 0, 0.22, 0.40, 0.22,  legSwing, 0, cMottle, cLight, cFlash);
      return;
    }

    if (m.type === 'skeleton') {
      var bone = [0.88, 0.87, 0.82, 1];
      var boneDark = [0.72, 0.71, 0.66, 1];
      var socket = [0.12, 0.12, 0.14, 1];
      var bowWood = [0.48, 0.30, 0.14, 1];
      var bowString = [0.92, 0.92, 0.90, 1];
      // Skull + eye sockets + jaw
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, 0, 1.42, 0, 0, 0.23, 0, 0.44, 0.44, 0.44, m.headPitch, 0, bone, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, 0, 1.42, 0, -0.10, 0.24, -0.225, 0.10, 0.09, 0.03, m.headPitch, 0, socket, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, 0, 1.42, 0,  0.10, 0.24, -0.225, 0.10, 0.09, 0.03, m.headPitch, 0, socket, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, 0, 1.42, 0, 0, 0.11, -0.225, 0.24, 0.05, 0.03, m.headPitch, 0, socket, light, flash);
      // Ribcage torso
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, 0, 1.07, 0, 0, 0, 0, 0.44, 0.68, 0.20, 0, 0, boneDark, light, flash);
      // Thin bone arms (raised aiming bow)
      var bowPitch = HALF_PI + m.headPitch;
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, -0.30, 1.32, 0, 0, -0.32, 0, 0.11, 0.66, 0.11, bowPitch - 0.1, 0, bone, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1,  0.30, 1.32, 0, 0, -0.32, 0, 0.11, 0.66, 0.11, bowPitch, 0, bone, light, flash);
      // Bow held in right hand
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, 0.30, 1.32, 0, 0, -0.62, 0.06, 0.06, 0.08, 0.56, bowPitch, 0, bowWood, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, 0.30, 1.32, 0, 0, -0.54, 0.0,  0.025, 0.025, 0.52, bowPitch, 0, bowString, light, flash);
      // Thin bone legs
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1, -0.12, 0.72, 0, 0, -0.36, 0, 0.12, 0.72, 0.12,  legSwing, 0, bone, light, flash);
      emitPart(out, m.x, m.y, m.z, bodyRotY, 1,  0.12, 0.72, 0, 0, -0.36, 0, 0.12, 0.72, 0.12, -legSwing, 0, bone, light, flash);
    }
  };

  EntityManager.prototype.getRenderBoxes = function (world) {
    var activeWorld = world || this.world;
    var out = [];

    // 1. Mobs
    for (var i = 0; i < this.mobs.length; i++) {
      var m = this.mobs[i];
      if (!m.alive) continue;
      this._emitMobBoxes(out, m, activeWorld);
    }

    // 2. 3D Dropped Items (spinning + bobbing voxel cubes)
    for (var j = 0; j < this.drops.length; j++) {
      var d = this.drops[j];
      if (!d.alive) continue;
      var vis = getItemVisual(d.itemId);
      var bob = Math.sin(this._time * 3.6 + d.id * 1.7) * 0.08;
      var light = samplePackedLight(activeWorld, d.x, d.y + 0.25, d.z);
      var box = {
        pos: [d.x, d.y + 0.20 + bob, d.z],
        size: vis.isBlock ? [0.27, 0.27, 0.27] : [0.26, 0.26, 0.09],
        rotY: d.spin,
        rotX: 0,
        rotZ: 0,
        color: vis.color,
        light: light,
        flash: 0
      };
      if (vis.faces) {
        box.faces = vis.faces;
      } else if (typeof vis.texLayer === 'number') {
        box.texLayer = vis.texLayer;
      }
      out.push(box);
    }

    // 3. Primed TNT (rapidly flashing white & slightly swelling before blast)
    var texMap = getTex();
    var tntTop = texMap.TNT_TOP !== undefined ? texMap.TNT_TOP : 44;
    var tntSide = texMap.TNT_SIDE !== undefined ? texMap.TNT_SIDE : 45;
    var tntBot = texMap.TNT_BOTTOM !== undefined ? texMap.TNT_BOTTOM : 46;
    var tntFaces = [tntTop, tntBot, tntSide, tntSide, tntSide, tntSide];
    for (var k = 0; k < this.tnts.length; k++) {
      var t = this.tnts[k];
      if (!t.alive) continue;
      var elapsed = t.maxFuse - t.fuse;
      var flashOn = Math.floor(elapsed * (t.fuse < 1.0 ? 14 : 7)) % 2 === 0;
      var swell = t.fuse < 0.35 ? 1.0 + (0.35 - t.fuse) * 0.85 : 1.0;
      var tLight = flashOn ? 255 : samplePackedLight(activeWorld, t.x, t.y + 0.5, t.z);
      var tBox = {
        pos: [t.x, t.y + 0.49 * swell, t.z],
        size: [0.98 * swell, 0.98 * swell, 0.98 * swell],
        rotY: 0,
        rotX: 0,
        rotZ: 0,
        color: [1, 1, 1, 1],
        light: tLight,
        flash: 0
      };
      if (!flashOn) {
        tBox.faces = tntFaces;
      }
      out.push(tBox);
    }

    // 4. Arrows
    for (var aIdx = 0; aIdx < this.arrows.length; aIdx++) {
      var a = this.arrows[aIdx];
      if (!a.alive) continue;
      var hLen = Math.hypot(a.vx, a.vz) || 0.001;
      var aYaw = Math.atan2(a.vx, -a.vz);
      var aPitch = Math.atan2(a.vy, hLen);
      var aLight = samplePackedLight(activeWorld, a.x, a.y, a.z);
      out.push({
        pos: [a.x, a.y, a.z],
        size: [0.055, 0.055, 0.62],
        rotY: -aYaw,
        rotX: aPitch,
        rotZ: 0,
        color: [0.56, 0.38, 0.18, 1],
        light: aLight,
        flash: 0
      });
    }

    // 4b. XP Orbs (glowing oscillating lime/gold 3D cubes, full bright)
    for (var xIdx = 0; xIdx < this.xpOrbs.length; xIdx++) {
      var orb = this.xpOrbs[xIdx];
      if (!orb.alive) continue;
      var pulse = 0.5 + 0.5 * Math.sin(this._time * 7.5 + orb.id * 2.1);
      var orbBob = Math.sin(this._time * 4.5 + orb.id * 1.3) * 0.06;
      var orbSz = (orb.size || 0.16) * (0.92 + pulse * 0.18);
      out.push({
        pos: [orb.x, orb.y + 0.14 + orbBob, orb.z],
        size: [orbSz, orbSz, orbSz],
        rotY: orb.spin,
        rotX: orb.spin * 0.5,
        rotZ: 0,
        color: [0.38 + pulse * 0.60, 0.96 + pulse * 0.04, 0.18 + (1 - pulse) * 0.10, 0.96],
        light: 255,
        flash: 0
      });
    }

    // 5. Particles
    for (var pIdx = 0; pIdx < this.particles.length; pIdx++) {
      var p = this.particles[pIdx];
      var lifeFrac = clamp(1 - p.age / p.maxAge, 0, 1);
      var sz = p.size * (0.45 + 0.55 * lifeFrac);
      var pLight = p.fullBright ? 255 : samplePackedLight(activeWorld, p.x, p.y, p.z);
      var pBox = {
        pos: [p.x, p.y, p.z],
        size: [sz, sz, sz],
        rotY: p.rotY || 0,
        rotX: p.rotX || 0,
        rotZ: 0,
        color: [p.color[0], p.color[1], p.color[2], (p.color[3] !== undefined ? p.color[3] : 1) * Math.min(1, lifeFrac * 1.8)],
        light: pLight,
        flash: 0
      };
      if (typeof p.texLayer === 'number') {
        pBox.texLayer = p.texLayer;
      }
      out.push(pBox);
    }

    this.boxes = out;
    return out;
  };

  EntityManager.prototype.collectBoxes = EntityManager.prototype.getRenderBoxes;
  EntityManager.prototype.getBoxes = EntityManager.prototype.getRenderBoxes;

  MC.EntityManager = EntityManager;
})(typeof window !== 'undefined' ? (window.MC = window.MC || {}) : (globalThis.MC = globalThis.MC || {}));
