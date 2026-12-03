(function(MC) {
  'use strict';

  var HALF_W = 0.3;
  var HEIGHT = 1.8;
  var EYE_HEIGHT = 1.62;
  var CROUCH_EYE_HEIGHT = 1.35;
  var EPS = 1e-4;

  var GRAVITY = 28.0;
  var JUMP_VEL = 8.65;
  var WALK_SPEED = 4.317;
  var SPRINT_SPEED = 5.612;
  var SNEAK_SPEED = 1.55;
  var SWIM_SPEED = 2.5;
  var LAVA_SPEED = 1.5;
  var FLY_SPEED = 10.8;
  var FLY_SPRINT_SPEED = 16.0;
  var FLY_VERT_SPEED = 8.5;
  var LADDER_UP_SPEED = 3.5;
  var LADDER_DOWN_SPEED = -2.2;

  var REACH_SURVIVAL = 5.5;
  var REACH_CREATIVE = 7.0;
  var MOB_REACH = 3.8;
  var DOUBLE_TAP_WINDOW = 0.3;

  function getBlocks() {
    return MC.BLOCKS || {
      AIR: 0,
      GRASS: 1,
      DIRT: 2,
      WATER: 12,
      LAVA: 13,
      COAL_ORE: 23,
      DIAMOND_ORE: 26,
      REDSTONE_ORE: 27,
      CRAFTING_TABLE: 28,
      FURNACE: 29,
      FURNACE_LIT: 30,
      CHEST: 31,
      TORCH: 32,
      TNT: 35,
      CACTUS: 36,
      TALL_GRASS: 37,
      POPPY: 38,
      DANDELION: 39,
      SUGAR_CANE: 40,
      LADDER: 41,
      OBSIDIAN: 43,
      PORTAL: 46,
      OAK_DOOR_CLOSED: 47,
      OAK_DOOR_OPEN: 48,
      OAK_FENCE: 49,
      OAK_SLAB: 50,
      COBBLE_SLAB: 51,
      BED: 52,
      FIRE: 54
    };
  }

  function getItems() {
    return MC.ITEMS || {
      BOW: 136,
      ARROW: 137,
      FLINT_AND_STEEL: 138,
      BUCKET: 139,
      WATER_BUCKET: 140,
      LAVA_BUCKET: 141
    };
  }

  function xpForNextLevel(lvl) {
    var l = Math.max(0, Math.floor(lvl || 0));
    if (l <= 15) return 2 * l + 7;
    if (l <= 30) return 5 * l - 38;
    return 9 * l - 158;
  }

  function getBlockHeightById(id) {
    var B = getBlocks();
    if (id === B.OAK_SLAB || id === B.COBBLE_SLAB) return 0.5;
    if (id === B.BED) return 0.5625;
    if (id === B.OAK_FENCE) return 1.5;
    if (MC.Registry) {
      if (typeof MC.Registry.isSlab === 'function' && MC.Registry.isSlab(id)) return 0.5;
      if (typeof MC.Registry.isBed === 'function' && MC.Registry.isBed(id)) return 0.5625;
      if (typeof MC.Registry.isFence === 'function' && MC.Registry.isFence(id)) return 1.5;
    }
    return 1.0;
  }

  function getBlockCollisionHeight(world, bx, by, bz) {
    if (!world.isSolid(bx, by, bz)) return 0;
    var id = world.getBlock(bx, by, bz);
    return getBlockHeightById(id);
  }

  function isInteractiveBlock(blockId) {
    var B = getBlocks();
    return (
      blockId === B.CRAFTING_TABLE ||
      blockId === B.FURNACE ||
      blockId === B.FURNACE_LIT ||
      blockId === B.CHEST ||
      blockId === B.OAK_DOOR_CLOSED ||
      blockId === B.OAK_DOOR_OPEN ||
      blockId === B.BED
    );
  }

  function getBlockInfo(id) {
    if (MC.Registry && typeof MC.Registry.getBlockInfo === 'function') {
      return MC.Registry.getBlockInfo(id) || null;
    }
    return null;
  }

  function getItemInfo(id) {
    if (!id) return null;
    if (MC.Registry && typeof MC.Registry.getItemInfo === 'function') {
      return MC.Registry.getItemInfo(id) || null;
    }
    return null;
  }

  function isFluidBlock(id) {
    var B = getBlocks();
    if (id === B.WATER || id === B.LAVA) return true;
    var info = getBlockInfo(id);
    return !!(info && info.fluid);
  }

  function getBreakTime(blockId, heldId) {
    if (MC.Registry && typeof MC.Registry.getBreakTime === 'function') {
      return MC.Registry.getBreakTime(blockId, heldId);
    }
    var bInfo = getBlockInfo(blockId);
    if (!bInfo) return 0.5;
    if (bInfo.hardness === undefined || bInfo.hardness === null) return 0.5;
    if (bInfo.hardness < 0 || !isFinite(bInfo.hardness)) return Infinity;
    if (bInfo.hardness === 0) return 0;

    var hInfo = getItemInfo(heldId);
    var speed = 1.0;
    var canHarvest = !(bInfo.minTier > 0);

    if (hInfo && bInfo.tool && hInfo.toolType === bInfo.tool) {
      speed = hInfo.mineSpeed || 2.0;
      if ((hInfo.toolTier || 0) >= (bInfo.minTier || 0)) {
        canHarvest = true;
      }
    }

    var mult = canHarvest ? 1.5 : 5.0;
    return (bInfo.hardness * mult) / speed;
  }

  function canHarvestBlock(blockId, heldId) {
    var bInfo = getBlockInfo(blockId);
    if (!bInfo) return true;
    if (!bInfo.minTier || bInfo.minTier <= 0) return true;
    var hInfo = getItemInfo(heldId);
    if (!hInfo) return false;
    if (bInfo.tool && hInfo.toolType !== bInfo.tool) return false;
    return (hInfo.toolTier || 0) >= bInfo.minTier;
  }

  function playSound(audio, methodNames, fallbackName, arg) {
    if (!audio) return;
    if (Array.isArray(methodNames)) {
      for (var i = 0; i < methodNames.length; i++) {
        if (typeof audio[methodNames[i]] === 'function') {
          audio[methodNames[i]](arg);
          return;
        }
      }
    }
    if (typeof audio.play === 'function') {
      audio.play(fallbackName, arg);
    }
  }

  function spawnBlockParticles(entities, bx, by, bz, blockId, count) {
    if (!entities) return;
    if (typeof entities.spawnBlockParticles === 'function') {
      entities.spawnBlockParticles(bx + 0.5, by + 0.5, bz + 0.5, blockId, count);
    } else if (typeof entities.spawnBreakParticles === 'function') {
      entities.spawnBreakParticles(bx + 0.5, by + 0.5, bz + 0.5, blockId, count);
    } else if (typeof entities.spawnParticles === 'function') {
      entities.spawnParticles(bx + 0.5, by + 0.5, bz + 0.5, blockId, count);
    }
  }

  // =========================================================================
  // Static Amanatides & Woo 3D DDA Voxel Raycast
  // =========================================================================
  function raycastVoxel(world, ox, oy, oz, dx, dy, dz, maxDist, includeFluids) {
    if (!world || maxDist <= 0) return null;
    var hitFluids = (includeFluids && typeof includeFluids === 'object')
      ? !!includeFluids.includeFluids
      : !!includeFluids;
    var len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (len < 1e-9) return null;
    dx /= len;
    dy /= len;
    dz /= len;

    var bx = Math.floor(ox);
    var by = Math.floor(oy);
    var bz = Math.floor(oz);

    var stepX = dx > 0 ? 1 : (dx < 0 ? -1 : 0);
    var stepY = dy > 0 ? 1 : (dy < 0 ? -1 : 0);
    var stepZ = dz > 0 ? 1 : (dz < 0 ? -1 : 0);

    var tDeltaX = dx !== 0 ? Math.abs(1.0 / dx) : Infinity;
    var tDeltaY = dy !== 0 ? Math.abs(1.0 / dy) : Infinity;
    var tDeltaZ = dz !== 0 ? Math.abs(1.0 / dz) : Infinity;

    var tMaxX = dx > 0 ? (bx + 1 - ox) * tDeltaX : (dx < 0 ? (ox - bx) * tDeltaX : Infinity);
    var tMaxY = dy > 0 ? (by + 1 - oy) * tDeltaY : (dy < 0 ? (oy - by) * tDeltaY : Infinity);
    var tMaxZ = dz > 0 ? (bz + 1 - oz) * tDeltaZ : (dz < 0 ? (oz - bz) * tDeltaZ : Infinity);

    var nx = 0, ny = 0, nz = 0;
    var t = 0;
    var maxSteps = Math.ceil(maxDist * 3) + 8;

    for (var step = 0; step < maxSteps && t <= maxDist; step++) {
      var id = world.getBlock(bx, by, bz);
      if (id > 0 && (hitFluids || !isFluidBlock(id))) {
        return {
          x: bx,
          y: by,
          z: bz,
          nx: nx,
          ny: ny,
          nz: nz,
          placeX: bx + nx,
          placeY: by + ny,
          placeZ: bz + nz,
          blockId: id,
          dist: t
        };
      }

      if (tMaxX < tMaxY && tMaxX < tMaxZ) {
        t = tMaxX;
        bx += stepX;
        tMaxX += tDeltaX;
        nx = -stepX;
        ny = 0;
        nz = 0;
      } else if (tMaxY < tMaxZ) {
        t = tMaxY;
        by += stepY;
        tMaxY += tDeltaY;
        nx = 0;
        ny = -stepY;
        nz = 0;
      } else {
        t = tMaxZ;
        bz += stepZ;
        tMaxZ += tDeltaZ;
        nx = 0;
        ny = 0;
        nz = -stepZ;
      }
    }

    return null;
  }

  // =========================================================================
  // MC.Player
  // =========================================================================
  function Player(opts) {
    opts = opts || {};

    this.x = opts.x !== undefined ? opts.x : 0.5;
    this.y = opts.y !== undefined ? opts.y : 64.0;
    this.z = opts.z !== undefined ? opts.z : 0.5;
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this.yaw = opts.yaw || 0;
    this.pitch = opts.pitch || 0;

    this.onGround = false;
    this.inWater = false;
    this.inLava = false;
    this.headInWater = false;
    this.headInLava = false;
    this.onLadder = false;
    this.sprinting = false;
    this.sneaking = false;
    this.flying = false;

    this.maxHealth = 20;
    this.health = 20;
    this.maxHunger = 20;
    this.hunger = 20;
    this.saturation = 5.0;
    this.maxAir = 20;
    this.air = 20;
    this.dead = false;
    this.hurtFlash = 0;
    this.damageTilt = 0;
    this._damageTiltSign = 1;
    this.gameMode = opts.gameMode === 'creative' ? 'creative' : 'survival';

    // XP & leveling
    this.xpLevel = 0;
    this.xpProgress = 0;
    this.xpTotal = 0;

    // Bow & ranged combat
    this.bowDrawing = false;
    this.bowCharge = 0;
    this._bowHeldManual = false;

    // Portal, fire & sleep state
    this.inFire = false;
    this.fireTimer = 0;
    this.inPortal = false;
    this.portalTimer = 0;
    this.portalCooldown = 0;
    this.portalAlpha = 0;
    this.sleepFade = 0;
    this.onDimensionTravel = null;

    this.currentEyeHeight = EYE_HEIGHT;
    this.eyeHeight = EYE_HEIGHT;
    this.spawnPos = { x: this.x, y: this.y, z: this.z };
    this.spawnPoint = null;

    this.inventory = opts.inventory || (MC.Inventory ? new MC.Inventory() : null);

    // Targeting & mining
    this.targetHit = null;
    this.targetBlock = null;
    this.miningBlock = null;
    this.miningProgress = 0;
    this.crackStage = -1;
    this.miningSoundTimer = 0;
    this.mineCooldown = 0;
    this.attackCooldown = 0;
    this.placeCooldown = 0;

    // Survival timers & movement tracking
    this.fallDistance = 0;
    this.invulnTimer = 0;
    this.regenTimer = 0;
    this.starveTimer = 0;
    this.drownTimer = 0;
    this.lavaTimer = 0;
    this.exhaustion = 0;
    this.stepDist = 0;

    // Double-tap Space tracking (using deterministic elapsedTime)
    this.elapsedTime = 0;
    this.lastSpaceTime = -10;
    this.spaceWasDown = false;
    this._prevAttackDown = false;
    this._prevUseDown = false;

    // First-person hand animation
    this.walkPhase = 0;
    this.walkAmp = 0;
    this.bobX = 0;
    this.bobY = 0;
    this.swingProgress = 0;
    this.swinging = false;
  }

  Player.HALF_W = HALF_W;
  Player.HEIGHT = HEIGHT;
  Player.EYE_HEIGHT = EYE_HEIGHT;
  Player.CROUCH_EYE_HEIGHT = CROUCH_EYE_HEIGHT;
  Player.raycastVoxel = raycastVoxel;
  Player.xpForNextLevel = xpForNextLevel;

  Player.prototype.getEyePosition = function() {
    return [this.x, this.y + this.currentEyeHeight, this.z];
  };

  // Exact camera convention from architecture.md
  Player.prototype.getForward = function() {
    var cp = Math.cos(this.pitch);
    return [
      Math.sin(this.yaw) * cp,
      Math.sin(this.pitch),
      -Math.cos(this.yaw) * cp
    ];
  };

  Player.prototype.getRight = function() {
    return [Math.cos(this.yaw), 0, Math.sin(this.yaw)];
  };

  Player.prototype.getReach = function() {
    return this.gameMode === 'creative' ? REACH_CREATIVE : REACH_SURVIVAL;
  };

  Player.prototype.getUnderwaterState = function() {
    if (this.headInLava) return 2;
    if (this.headInWater) return 1;
    return 0;
  };

  Player.prototype.setGameMode = function(mode) {
    this.gameMode = (mode === 'creative') ? 'creative' : 'survival';
    if (this.gameMode === 'survival') {
      this.flying = false;
    } else {
      this.dead = false;
      this.health = this.maxHealth;
      this.hunger = this.maxHunger;
      this.air = this.maxAir;
      this.fallDistance = 0;
    }
  };

  Player.prototype.look = function(dYaw, dPitch) {
    this.yaw += dYaw;
    var limit = Math.PI * 0.5 - 0.005;
    this.pitch += dPitch;
    if (this.pitch > limit) this.pitch = limit;
    if (this.pitch < -limit) this.pitch = -limit;
  };

  Player.prototype.startSwing = function() {
    this.swinging = true;
    this.swingProgress = 0;
  };

  Player.prototype.getHeldItemState = function(world) {
    var sel = this.inventory ? this.inventory.getSelected() : null;
    var eye = this.getEyePosition();
    var light = 240;
    if (world && typeof world.getPackedLight === 'function') {
      light = world.getPackedLight(Math.floor(eye[0]), Math.floor(eye[1]), Math.floor(eye[2]));
    }
    return {
      id: (sel && sel.id) ? sel.id : 0,
      swingProgress: this.swingProgress,
      bobX: this.bobX,
      bobY: this.bobY,
      light: light,
      bowCharge: this.bowCharge,
      bowDrawing: this.bowDrawing
    };
  };

  Player.prototype.getRenderState = function(world) {
    return {
      camPos: this.getEyePosition(),
      yaw: this.yaw,
      pitch: this.pitch,
      underwater: this.getUnderwaterState(),
      targetBlock: this.targetBlock,
      crackStage: this.crackStage,
      heldItem: this.getHeldItemState(world),
      bowCharge: this.bowCharge,
      damageTilt: this.damageTilt,
      portalAlpha: this.portalAlpha,
      sleepFade: this.sleepFade,
      sprinting: this.sprinting
    };
  };

  Player.prototype.raycastBlock = function(world, maxDist, includeFluids) {
    var eye = this.getEyePosition();
    var fwd = this.getForward();
    var reach = maxDist !== undefined ? maxDist : this.getReach();
    return raycastVoxel(world, eye[0], eye[1], eye[2], fwd[0], fwd[1], fwd[2], reach, includeFluids);
  };

  // =========================================================================
  // AABB Collision & Support Helpers (Slab/Bed step-up & 1.5-block Fence)
  // =========================================================================
  Player.prototype.collidesAt = function(world, px, py, pz) {
    var x0 = Math.floor(px - HALF_W + EPS);
    var x1 = Math.floor(px + HALF_W - EPS);
    var y0 = Math.floor(py - 0.55 + EPS);
    var y1 = Math.floor(py + HEIGHT - EPS);
    var z0 = Math.floor(pz - HALF_W + EPS);
    var z1 = Math.floor(pz + HALF_W - EPS);

    for (var bx = x0; bx <= x1; bx++) {
      for (var by = y0; by <= y1; by++) {
        for (var bz = z0; bz <= z1; bz++) {
          var h = getBlockCollisionHeight(world, bx, by, bz);
          if (h > 0 && by < py + HEIGHT - EPS && (by + h) > py + EPS) {
            return true;
          }
        }
      }
    }
    return false;
  };

  Player.prototype.hasGroundSupport = function(world, px, py, pz) {
    var x0 = Math.floor(px - HALF_W + EPS);
    var x1 = Math.floor(px + HALF_W - EPS);
    var z0 = Math.floor(pz - HALF_W + EPS);
    var z1 = Math.floor(pz + HALF_W - EPS);
    var yMin = Math.floor(py - 1.55);
    var yMax = Math.floor(py + 0.05);

    for (var bx = x0; bx <= x1; bx++) {
      for (var by = yMin; by <= yMax; by++) {
        for (var bz = z0; bz <= z1; bz++) {
          var h = getBlockCollisionHeight(world, bx, by, bz);
          if (h > 0) {
            var top = by + h;
            if (top >= py - 0.06 && top <= py + 0.06) {
              return true;
            }
          }
        }
      }
    }
    return false;
  };

  Player.prototype.overlapsBlock = function(bx, by, bz, blockId) {
    var h = blockId !== undefined ? getBlockHeightById(blockId) : 1.0;
    return (
      bx < this.x + HALF_W - EPS &&
      bx + 1 > this.x - HALF_W + EPS &&
      by < this.y + HEIGHT - EPS &&
      by + h > this.y + EPS &&
      bz < this.z + HALF_W - EPS &&
      bz + 1 > this.z - HALF_W + EPS
    );
  };

  Player.prototype._clampEdgeGuardAxis = function(world, dx, dz) {
    if (!this.hasGroundSupport(world, this.x, this.y, this.z)) {
      return { dx: dx, dz: dz };
    }

    // Clamp X step so sneaking never steps off a ledge
    if (dx !== 0 && !this.hasGroundSupport(world, this.x + dx, this.y, this.z)) {
      var lo = 0, hi = 1;
      for (var i = 0; i < 6; i++) {
        var mid = (lo + hi) * 0.5;
        if (this.hasGroundSupport(world, this.x + dx * mid, this.y, this.z)) {
          lo = mid;
        } else {
          hi = mid;
        }
      }
      dx = dx * lo;
      if (Math.abs(dx) < 1e-4) dx = 0;
      this.vx = 0;
    }

    // Clamp Z step against the updated X position
    if (dz !== 0 && !this.hasGroundSupport(world, this.x + dx, this.y, this.z + dz)) {
      var loZ = 0, hiZ = 1;
      for (var j = 0; j < 6; j++) {
        var midZ = (loZ + hiZ) * 0.5;
        if (this.hasGroundSupport(world, this.x + dx, this.y, this.z + dz * midZ)) {
          loZ = midZ;
        } else {
          hiZ = midZ;
        }
      }
      dz = dz * loZ;
      if (Math.abs(dz) < 1e-4) dz = 0;
      this.vz = 0;
    }

    return { dx: dx, dz: dz };
  };

  Player.prototype.moveAndCollide = function(world, dx, dy, dz) {
    if (this.sneaking && this.onGround && !this.flying && !this.inWater && !this.inLava && !this.onLadder) {
      var guarded = this._clampEdgeGuardAxis(world, dx, dz);
      dx = guarded.dx;
      dz = guarded.dz;
    }

    var x0, x1, y0, y1, z0, z1, bx, by, bz, h, blockTop;

    // 1. X axis (with half-height slab/bed step-up)
    if (dx !== 0) {
      this.x += dx;
      x0 = Math.floor(this.x - HALF_W + EPS);
      x1 = Math.floor(this.x + HALF_W - EPS);
      y0 = Math.floor(this.y - 0.55 + EPS);
      y1 = Math.floor(this.y + HEIGHT - EPS);
      z0 = Math.floor(this.z - HALF_W + EPS);
      z1 = Math.floor(this.z + HALF_W - EPS);

      var hitX = false;
      var snapX = dx > 0 ? Infinity : -Infinity;
      var stepTopX = -Infinity;
      var canStepX = true;
      for (bx = x0; bx <= x1; bx++) {
        for (by = y0; by <= y1; by++) {
          for (bz = z0; bz <= z1; bz++) {
            h = getBlockCollisionHeight(world, bx, by, bz);
            if (h > 0 && by < this.y + HEIGHT - EPS && (by + h) > this.y + EPS) {
              hitX = true;
              blockTop = by + h;
              if (blockTop > stepTopX) stepTopX = blockTop;
              if (h > 0.6 || blockTop > this.y + 0.6) {
                canStepX = false;
              }
              if (dx > 0) {
                if (bx < snapX) snapX = bx;
              } else {
                if (bx > snapX) snapX = bx;
              }
            }
          }
        }
      }
      if (hitX) {
        if (canStepX && stepTopX > this.y && (stepTopX - this.y) <= 0.6 && !this.collidesAt(world, this.x, stepTopX, this.z)) {
          this.y = stepTopX;
        } else {
          if (dx > 0) {
            this.x = snapX - HALF_W - EPS;
          } else {
            this.x = snapX + 1 + HALF_W + EPS;
          }
          this.vx = 0;
        }
      }
    }

    // 2. Z axis (with half-height slab/bed step-up)
    if (dz !== 0) {
      this.z += dz;
      x0 = Math.floor(this.x - HALF_W + EPS);
      x1 = Math.floor(this.x + HALF_W - EPS);
      y0 = Math.floor(this.y - 0.55 + EPS);
      y1 = Math.floor(this.y + HEIGHT - EPS);
      z0 = Math.floor(this.z - HALF_W + EPS);
      z1 = Math.floor(this.z + HALF_W - EPS);

      var hitZ = false;
      var snapZ = dz > 0 ? Infinity : -Infinity;
      var stepTopZ = -Infinity;
      var canStepZ = true;
      for (bx = x0; bx <= x1; bx++) {
        for (by = y0; by <= y1; by++) {
          for (bz = z0; bz <= z1; bz++) {
            h = getBlockCollisionHeight(world, bx, by, bz);
            if (h > 0 && by < this.y + HEIGHT - EPS && (by + h) > this.y + EPS) {
              hitZ = true;
              blockTop = by + h;
              if (blockTop > stepTopZ) stepTopZ = blockTop;
              if (h > 0.6 || blockTop > this.y + 0.6) {
                canStepZ = false;
              }
              if (dz > 0) {
                if (bz < snapZ) snapZ = bz;
              } else {
                if (bz > snapZ) snapZ = bz;
              }
            }
          }
        }
      }
      if (hitZ) {
        if (canStepZ && stepTopZ > this.y && (stepTopZ - this.y) <= 0.6 && !this.collidesAt(world, this.x, stepTopZ, this.z)) {
          this.y = stepTopZ;
        } else {
          if (dz > 0) {
            this.z = snapZ - HALF_W - EPS;
          } else {
            this.z = snapZ + 1 + HALF_W + EPS;
          }
          this.vz = 0;
        }
      }
    }

    // 3. Y axis
    this.onGround = false;
    if (dy !== 0) {
      this.y += dy;
      x0 = Math.floor(this.x - HALF_W + EPS);
      x1 = Math.floor(this.x + HALF_W - EPS);
      y0 = Math.floor(this.y - 0.55 + EPS);
      y1 = Math.floor(this.y + HEIGHT - EPS);
      z0 = Math.floor(this.z - HALF_W + EPS);
      z1 = Math.floor(this.z + HALF_W - EPS);

      var hitY = false;
      var snapY = dy > 0 ? Infinity : -Infinity;
      for (bx = x0; bx <= x1; bx++) {
        for (by = y0; by <= y1; by++) {
          for (bz = z0; bz <= z1; bz++) {
            h = getBlockCollisionHeight(world, bx, by, bz);
            if (h > 0 && by < this.y + HEIGHT - EPS && (by + h) > this.y + EPS) {
              hitY = true;
              if (dy > 0) {
                if (by < snapY) snapY = by;
              } else {
                blockTop = by + h;
                if (blockTop > snapY) snapY = blockTop;
              }
            }
          }
        }
      }
      if (hitY) {
        if (dy > 0) {
          this.y = snapY - HEIGHT - EPS;
        } else {
          this.y = snapY;
          this.onGround = true;
        }
        this.vy = 0;
      }
    } else if (!this.flying) {
      this.onGround = this.hasGroundSupport(world, this.x, this.y, this.z);
    }
  };

  Player.prototype._sampleEnvironment = function(world) {
    var B = getBlocks();
    var x0 = Math.floor(this.x - HALF_W + EPS);
    var x1 = Math.floor(this.x + HALF_W - EPS);
    var y0 = Math.floor(this.y + 0.1);
    var y1 = Math.floor(this.y + HEIGHT - 0.15);
    var z0 = Math.floor(this.z - HALF_W + EPS);
    var z1 = Math.floor(this.z + HALF_W - EPS);

    var water = false;
    var lava = false;
    var ladder = false;
    var fire = false;
    var portal = false;

    for (var bx = x0; bx <= x1; bx++) {
      for (var by = y0; by <= y1; by++) {
        for (var bz = z0; bz <= z1; bz++) {
          if (!water && world.isWater && world.isWater(bx, by, bz)) water = true;
          if (!lava && world.isLava && world.isLava(bx, by, bz)) lava = true;
          if (!ladder && world.isClimbable && world.isClimbable(bx, by, bz)) ladder = true;
          if (!fire || !portal) {
            var bid = world.getBlock(bx, by, bz);
            if (!fire && (bid === B.FIRE || (MC.Registry && MC.Registry.isFire && MC.Registry.isFire(bid)))) {
              fire = true;
            }
            if (!portal && (bid === B.PORTAL || (MC.Registry && MC.Registry.isPortal && MC.Registry.isPortal(bid)))) {
              portal = true;
            }
          }
        }
      }
    }

    this.inWater = water;
    this.inLava = lava;
    this.onLadder = ladder;
    this.inFire = fire;
    this.inPortal = portal;

    var ex = Math.floor(this.x);
    var ey = Math.floor(this.y + this.currentEyeHeight);
    var ez = Math.floor(this.z);
    this.headInWater = !!(world.isWater && world.isWater(ex, ey, ez));
    this.headInLava = !!(world.isLava && world.isLava(ex, ey, ez));
  };

  // =========================================================================
  // XP, Health, Damage, Armor, Hunger & Respawn
  // =========================================================================
  Player.prototype.addXP = function(amount, audio) {
    if (!isFinite(amount) || amount <= 0) {
      return { leveledUp: false, level: this.xpLevel, progress: this.xpProgress, total: this.xpTotal };
    }
    this.xpTotal += amount;
    var leveledUp = false;
    var req = xpForNextLevel(this.xpLevel);
    var cur = this.xpProgress * req + amount;
    while (cur >= req) {
      cur -= req;
      this.xpLevel += 1;
      leveledUp = true;
      req = xpForNextLevel(this.xpLevel);
    }
    this.xpProgress = Math.max(0, Math.min(0.999999, cur / req));
    if (leveledUp) {
      playSound(audio, ['playLevelUp'], 'levelup');
    }
    return { leveledUp: leveledUp, level: this.xpLevel, progress: this.xpProgress, total: this.xpTotal };
  };

  Player.prototype.damage = function(amount, source, audio, knockback) {
    if (Array.isArray(source)) {
      knockback = source;
      source = 'mob';
    }
    if (this.dead || this.gameMode === 'creative') return false;
    if (!isFinite(amount) || amount <= 0) return false;
    if (this.invulnTimer > 0 && source !== 'void' && source !== 'starve') return false;

    var rawAmount = amount;
    var effectiveAmount = rawAmount;
    var bypassArmor = (source === 'drown' || source === 'starve' || source === 'fall' || source === 'void');

    if (!bypassArmor && this.inventory && typeof this.inventory.getArmorPoints === 'function') {
      var armorPts = this.inventory.getArmorPoints();
      if (armorPts > 0) {
        var reduction = Math.min(0.75, armorPts * 0.035);
        effectiveAmount = rawAmount * (1 - reduction);
        if (typeof this.inventory.damageArmor === 'function') {
          var armorRes = this.inventory.damageArmor(rawAmount);
          if (armorRes && armorRes.broken && armorRes.broken.length > 0) {
            playSound(audio, ['playBreakTool', 'playBreak'], 'break');
          }
        }
      }
    }

    this.health = Math.max(0, this.health - effectiveAmount);
    this.hurtFlash = 1.0;
    this.damageTilt = this._damageTiltSign;
    this._damageTiltSign = -this._damageTiltSign;
    this.invulnTimer = 0.45;

    if (knockback && knockback.length >= 3) {
      this.vx += knockback[0];
      this.vy = Math.max(this.vy, knockback[1]);
      this.vz += knockback[2];
    }

    playSound(audio, ['playHurt', 'playDamage'], 'hurt');

    if (this.health <= 0) {
      this.dead = true;
      this.miningBlock = null;
      this.miningProgress = 0;
      this.crackStage = -1;
      this.bowDrawing = false;
      this.bowCharge = 0;
      this._bowHeldManual = false;
    }
    return true;
  };

  Player.prototype.takeDamage = Player.prototype.damage;

  Player.prototype.heal = function(amount) {
    if (this.dead || amount <= 0) return;
    this.health = Math.min(this.maxHealth, this.health + amount);
  };

  Player.prototype.addExhaustion = function(amount) {
    if (this.gameMode !== 'survival' || this.dead) return;
    this.exhaustion += amount;
    while (this.exhaustion >= 4.0) {
      this.exhaustion -= 4.0;
      if (this.saturation > 0) {
        this.saturation = Math.max(0, this.saturation - 1.0);
      } else if (this.hunger > 0) {
        this.hunger = Math.max(0, this.hunger - 1);
      }
    }
  };

  Player.prototype._decayCameraEffects = function(dt) {
    if (this.hurtFlash > 0) this.hurtFlash = Math.max(0, this.hurtFlash - dt * 3.0);
    if (this.damageTilt !== 0) {
      var tiltStep = dt / 0.25;
      if (Math.abs(this.damageTilt) <= tiltStep) {
        this.damageTilt = 0;
      } else {
        this.damageTilt -= (this.damageTilt > 0 ? 1 : -1) * tiltStep;
      }
    }
    if (this.sleepFade > 0) {
      this.sleepFade = Math.max(0, this.sleepFade - dt * 1.2);
    }
  };

  Player.prototype._updatePortal = function(dt, world, audio, callbacks) {
    if (this.portalCooldown > 0) {
      this.portalCooldown = Math.max(0, this.portalCooldown - dt);
    }
    if (this.inPortal && this.portalCooldown <= 0) {
      this.portalTimer += dt;
      if (this.portalTimer >= 2.5) {
        this.portalTimer = 0;
        this.portalCooldown = 4.5;
        this.portalAlpha = 0;
        var targetDim = (world && world.dimension === 'nether') ? 'overworld' : 'nether';
        playSound(audio, ['playPortal'], 'portal');
        if (callbacks && typeof callbacks.onDimensionTravel === 'function') {
          callbacks.onDimensionTravel(targetDim, this);
        } else if (typeof this.onDimensionTravel === 'function') {
          this.onDimensionTravel(targetDim, this);
        }
      } else {
        this.portalAlpha = Math.min(1, this.portalTimer / 2.2);
      }
    } else {
      if (this.portalTimer > 0) {
        this.portalTimer = Math.max(0, this.portalTimer - dt * 3.0);
      }
      this.portalAlpha = Math.min(1, this.portalTimer / 2.2);
    }
  };

  Player.prototype._updateSurvivalStats = function(dt, audio) {
    if (this.invulnTimer > 0) this.invulnTimer = Math.max(0, this.invulnTimer - dt);
    this._decayCameraEffects(dt);

    if (this.gameMode !== 'survival' || this.dead) return;

    // Void damage
    if (this.y < -12) {
      this.damage(4, 'void', audio);
    }

    // Lava damage
    if (this.inLava) {
      this.lavaTimer += dt;
      if (this.lavaTimer >= 0.5) {
        this.lavaTimer -= 0.5;
        this.damage(4, 'lava', audio);
      }
    } else {
      this.lavaTimer = 0;
    }

    // Fire damage (1 HP every 0.7s)
    if (this.inFire) {
      this.fireTimer += dt;
      if (this.fireTimer >= 0.7) {
        this.fireTimer -= 0.7;
        this.damage(1, 'fire', audio);
      }
    } else {
      this.fireTimer = 0;
    }

    // Drowning
    if (this.headInWater) {
      this.air = Math.max(0, this.air - dt * (20 / 15));
      if (this.air <= 0) {
        this.drownTimer += dt;
        if (this.drownTimer >= 1.0) {
          this.drownTimer -= 1.0;
          this.damage(2, 'drown', audio);
        }
      }
    } else {
      this.air = Math.min(this.maxAir, this.air + dt * 10.0);
      this.drownTimer = 0;
    }

    // Natural health regeneration when hunger >= 18
    if (this.hunger >= 18 && this.health < this.maxHealth) {
      this.regenTimer += dt;
      var regenInterval = this.saturation > 0 ? 1.5 : 3.5;
      if (this.regenTimer >= regenInterval) {
        this.regenTimer -= regenInterval;
        this.heal(1);
        this.addExhaustion(3.0);
      }
    } else {
      this.regenTimer = 0;
    }

    // Starvation when hunger == 0
    if (this.hunger <= 0) {
      this.starveTimer += dt;
      if (this.starveTimer >= 4.0) {
        this.starveTimer -= 4.0;
        this.damage(1, 'starve', audio);
      }
    } else {
      this.starveTimer = 0;
    }
  };

  Player.prototype.respawn = function(world) {
    var sp = this.spawnPoint ||
      ((world && typeof world.getSpawnPosition === 'function')
        ? world.getSpawnPosition()
        : this.spawnPos);

    if (Array.isArray(sp)) {
      this.x = sp[0];
      this.y = sp[1];
      this.z = sp[2];
    } else if (sp && typeof sp === 'object') {
      this.x = sp.x !== undefined ? sp.x : 0.5;
      this.y = sp.y !== undefined ? sp.y : 64.0;
      this.z = sp.z !== undefined ? sp.z : 0.5;
    }

    this.spawnPos = { x: this.x, y: this.y, z: this.z };
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this.health = this.maxHealth;
    this.hunger = this.maxHunger;
    this.saturation = 5.0;
    this.air = this.maxAir;
    this.dead = false;
    this.hurtFlash = 0;
    this.damageTilt = 0;
    this.sleepFade = 0;
    this.invulnTimer = 1.0;
    this.fallDistance = 0;
    this.regenTimer = 0;
    this.starveTimer = 0;
    this.drownTimer = 0;
    this.lavaTimer = 0;
    this.fireTimer = 0;
    this.portalTimer = 0;
    this.portalCooldown = 0;
    this.portalAlpha = 0;
    this.bowDrawing = false;
    this.bowCharge = 0;
    this._bowHeldManual = false;
    this.exhaustion = 0;
    this.flying = false;
    this.miningBlock = null;
    this.miningProgress = 0;
    this.crackStage = -1;
  };

  // =========================================================================
  // Combat, Mining & Right-Click Interaction
  // =========================================================================
  Player.prototype._tryAttackMob = function(entities, audio) {
    if (!entities || typeof entities.raycastMob !== 'function') return false;
    if (this.attackCooldown > 0) return false;

    var eye = this.getEyePosition();
    var fwd = this.getForward();
    var hit = entities.raycastMob(eye, fwd, MOB_REACH);
    if (!hit) return false;

    var mob = hit.mob || hit;
    var dist = hit.dist !== undefined ? hit.dist : (hit.distance !== undefined ? hit.distance : 0);
    if (this.targetHit && dist > this.targetHit.dist) {
      return false;
    }

    var held = this.inventory ? this.inventory.getSelected() : null;
    var hInfo = held ? getItemInfo(held.id) : null;
    var dmg = (hInfo && typeof hInfo.damage === 'number' && hInfo.damage > 0) ? hInfo.damage : 1;
    // Critical hit bonus when falling
    if (!this.onGround && !this.inWater && !this.flying && this.vy < -0.5) {
      dmg = Math.round(dmg * 1.5);
    }

    var kbDir = [fwd[0], 0.35, fwd[2]];
    var playedByEntity = false;
    if (typeof entities.hitMob === 'function') {
      if (entities.hitMob(mob, dmg, kbDir, this) === false) return false;
    } else if (typeof entities.damageMob === 'function') {
      if (entities.damageMob(mob, dmg, kbDir, audio) === false) return false;
      playedByEntity = true;
    } else if (typeof mob.hurt === 'function') {
      mob.hurt(dmg, kbDir[0] * 6, kbDir[2] * 6);
    } else if (typeof mob.hp === 'number') {
      mob.hp -= dmg;
      mob.hurtFlash = 1.0;
      if (typeof mob.vx === 'number') mob.vx += fwd[0] * 6.0;
      if (typeof mob.vy === 'number') mob.vy = Math.max(mob.vy, 4.0);
      if (typeof mob.vz === 'number') mob.vz += fwd[2] * 6.0;
    }

    if (this.gameMode === 'survival' && this.inventory && hInfo && hInfo.durability > 0) {
      var res = this.inventory.damageSelectedTool(1);
      if (res.broken) {
        playSound(audio, ['playBreakTool', 'playBreak'], 'break');
      }
    }

    this.addExhaustion(0.1);
    this.startSwing();
    this.attackCooldown = 0.35;
    if (!playedByEntity) {
      playSound(audio, ['playHit', 'playAttack'], 'hit');
    }
    return true;
  };

  Player.prototype._dropBlockEntityContents = function(world, entities, bx, by, bz) {
    if (!world || typeof world.getBlockEntity !== 'function') return;
    var be = world.getBlockEntity(bx, by, bz);
    if (!be) return;

    if (entities && typeof entities.spawnDrop === 'function') {
      if (Array.isArray(be.slots)) {
        for (var i = 0; i < be.slots.length; i++) {
          var s = be.slots[i];
          if (s && s.id && s.count > 0) {
            entities.spawnDrop(bx + 0.5, by + 0.5, bz + 0.5, s.id, s.count);
          }
        }
      }
      if (be.input && be.input.id && be.input.count > 0) {
        entities.spawnDrop(bx + 0.5, by + 0.5, bz + 0.5, be.input.id, be.input.count);
      }
      if (be.fuel && be.fuel.id && be.fuel.count > 0) {
        entities.spawnDrop(bx + 0.5, by + 0.5, bz + 0.5, be.fuel.id, be.fuel.count);
      }
      if (be.output && be.output.id && be.output.count > 0) {
        entities.spawnDrop(bx + 0.5, by + 0.5, bz + 0.5, be.output.id, be.output.count);
      }
    }

    if (typeof world.deleteBlockEntity === 'function') {
      world.deleteBlockEntity(bx, by, bz);
    }
  };

  Player.prototype._completeBlockBreak = function(world, entities, audio, hit) {
    var bx = hit.x, by = hit.y, bz = hit.z;
    var blockId = hit.blockId;
    var B = getBlocks();
    var bInfo = getBlockInfo(blockId);
    var held = this.inventory ? this.inventory.getSelected() : null;
    var heldId = held ? held.id : 0;

    if (this.gameMode === 'survival') {
      this._dropBlockEntityContents(world, entities, bx, by, bz);
    } else if (typeof world.deleteBlockEntity === 'function') {
      world.deleteBlockEntity(bx, by, bz);
    }

    world.setBlock(bx, by, bz, B.AIR, { recordMod: true });

    if (this.gameMode === 'survival') {
      var drop = null;
      if (MC.Registry && typeof MC.Registry.getBlockDrop === 'function') {
        drop = MC.Registry.getBlockDrop(blockId, heldId);
      } else if (canHarvestBlock(blockId, heldId)) {
        var dropId = blockId;
        var dropCount = 1;
        if (bInfo) {
          if (bInfo.drop !== undefined) dropId = bInfo.drop;
          if (bInfo.dropCount !== undefined) dropCount = bInfo.dropCount;
        }
        if (blockId === B.FURNACE_LIT && dropId === B.FURNACE_LIT) {
          dropId = B.FURNACE;
        }
        if (dropId > 0 && dropCount > 0) {
          drop = { id: dropId, count: dropCount };
        }
      }
      if (drop && drop.id > 0 && drop.count > 0 && entities && typeof entities.spawnDrop === 'function') {
        entities.spawnDrop(bx + 0.5, by + 0.5, bz + 0.5, drop.id, drop.count);
      }

      // Ore mining XP in Survival
      var oreXP = 0;
      if (blockId === B.COAL_ORE) oreXP = 1;
      else if (blockId === B.REDSTONE_ORE) oreXP = 3;
      else if (blockId === B.DIAMOND_ORE) oreXP = 5;
      if (oreXP > 0 && drop) {
        if (entities && typeof entities.spawnXP === 'function') {
          entities.spawnXP(bx + 0.5, by + 0.5, bz + 0.5, oreXP);
        } else {
          this.addXP(oreXP, audio);
        }
      }

      if (this.inventory && held) {
        var hInfo = getItemInfo(held.id);
        if (hInfo && hInfo.durability > 0) {
          var durRes = this.inventory.damageSelectedTool(1);
          if (durRes.broken) {
            playSound(audio, ['playBreakTool', 'playBreak'], 'break');
          }
        }
      }
      this.addExhaustion(0.025);
    }

    spawnBlockParticles(entities, bx, by, bz, blockId, 10);
    playSound(audio, ['playBreak', 'playDig'], 'break', bInfo ? bInfo.material : null);

    this.miningBlock = null;
    this.miningProgress = 0;
    this.crackStage = -1;
    this.miningSoundTimer = 0;
    this.mineCooldown = this.gameMode === 'creative' ? 0.2 : 0.12;
  };

  Player.prototype._updateMiningAndCombat = function(dt, attackDown, attackJustPressed, world, entities, audio) {
    if (this.attackCooldown > 0) this.attackCooldown = Math.max(0, this.attackCooldown - dt);
    if (this.mineCooldown > 0) this.mineCooldown = Math.max(0, this.mineCooldown - dt);

    if (attackJustPressed) {
      if (this._tryAttackMob(entities, audio)) {
        this.miningBlock = null;
        this.miningProgress = 0;
        this.crackStage = -1;
        return;
      }
    }

    if (!attackDown || !this.targetHit) {
      this.miningBlock = null;
      this.miningProgress = 0;
      this.crackStage = -1;
      this.miningSoundTimer = 0;
      if (attackJustPressed && !this.swinging) {
        this.startSwing();
      }
      return;
    }

    if (this.mineCooldown > 0) return;

    var hit = this.targetHit;
    if (!this.swinging) {
      this.startSwing();
    }

    // Instant break in Creative mode
    if (this.gameMode === 'creative') {
      this._completeBlockBreak(world, entities, audio, hit);
      return;
    }

    if (
      !this.miningBlock ||
      this.miningBlock[0] !== hit.x ||
      this.miningBlock[1] !== hit.y ||
      this.miningBlock[2] !== hit.z
    ) {
      this.miningBlock = [hit.x, hit.y, hit.z];
      this.miningProgress = 0;
      this.crackStage = 0;
      this.miningSoundTimer = 0;
    }

    var held = this.inventory ? this.inventory.getSelected() : null;
    var heldId = held ? held.id : 0;
    var breakTime = getBreakTime(hit.blockId, heldId);

    if (!isFinite(breakTime) || breakTime < 0) {
      this.crackStage = -1;
      return;
    }

    if (breakTime === 0) {
      this._completeBlockBreak(world, entities, audio, hit);
      return;
    }

    this.miningProgress += dt / breakTime;
    this.crackStage = Math.min(7, Math.floor(this.miningProgress * 8));

    this.miningSoundTimer += dt;
    if (this.miningSoundTimer >= 0.22) {
      this.miningSoundTimer -= 0.22;
      var bInfo = getBlockInfo(hit.blockId);
      playSound(audio, ['playDig', 'playStep'], 'dig', bInfo ? bInfo.material : null);
      spawnBlockParticles(entities, hit.x, hit.y, hit.z, hit.blockId, 3);
    }

    if (this.miningProgress >= 1.0) {
      this._completeBlockBreak(world, entities, audio, hit);
    }
  };

  Player.prototype._hasBlockSupport = function(world, blockId, px, py, pz, hit) {
    var B = getBlocks();
    if (blockId === B.TORCH) {
      if (hit && hit.ny < 0) return false;
      if (world.isSolid(px, py - 1, pz)) return true;
      if (hit && world.isSolid(hit.x, hit.y, hit.z)) return true;
      return (
        world.isSolid(px + 1, py, pz) ||
        world.isSolid(px - 1, py, pz) ||
        world.isSolid(px, py, pz + 1) ||
        world.isSolid(px, py, pz - 1)
      );
    }
    if (
      blockId === B.POPPY ||
      blockId === B.DANDELION ||
      blockId === B.TALL_GRASS ||
      blockId === B.SUGAR_CANE ||
      blockId === B.CACTUS
    ) {
      return world.isSolid(px, py - 1, pz);
    }
    if (blockId === B.LADDER) {
      return (
        world.isSolid(px + 1, py, pz) ||
        world.isSolid(px - 1, py, pz) ||
        world.isSolid(px, py, pz + 1) ||
        world.isSolid(px, py, pz - 1)
      );
    }
    return true;
  };

  Player.prototype._canDrawBow = function() {
    var I = getItems();
    var held = this.inventory ? this.inventory.getSelected() : null;
    if (!held || held.id !== I.BOW) return false;
    if (this.gameMode === 'creative') return true;
    return !!(this.inventory && typeof this.inventory.hasItem === 'function' && this.inventory.hasItem(I.ARROW, 1));
  };

  Player.prototype._releaseBow = function(entities, audio) {
    var I = getItems();
    var charge = this.bowCharge;
    var wasDrawing = this.bowDrawing;
    this.bowDrawing = false;
    this.bowCharge = 0;
    this._bowHeldManual = false;

    if (!wasDrawing || charge < 0.15) return null;
    if (!this._canDrawBow()) return null;

    var eye = this.getEyePosition();
    var fwd = this.getForward();
    var speed = 16 + 24 * charge;
    var dmg = Math.round(2 + 7 * charge);

    if (entities && typeof entities.spawnPlayerArrow === 'function') {
      entities.spawnPlayerArrow(eye, fwd, speed, dmg);
    }

    playSound(audio, ['playBowRelease'], 'bow');

    if (this.gameMode === 'survival' && this.inventory) {
      this.inventory.removeItem(I.ARROW, 1);
      var bowRes = this.inventory.damageSelectedTool(1);
      if (bowRes.broken) {
        playSound(audio, ['playBreakTool', 'playBreak'], 'break');
      }
    }

    this.startSwing();
    this.placeCooldown = 0.2;
    return { action: 'fireArrow', charge: charge, speed: speed, damage: dmg };
  };

  Player.prototype.onRightClickDown = function(world, entities, audio, callbacks) {
    if (this.dead) return null;
    var hit = this.targetHit || (world ? this.raycastBlock(world, this.getReach()) : null);
    if (this._canDrawBow() && !(hit && !this.sneaking && isInteractiveBlock(hit.blockId))) {
      this.bowDrawing = true;
      this._bowHeldManual = true;
      return { action: 'bowDraw' };
    }
    return this.interact(world, entities, audio, callbacks);
  };

  Player.prototype.onRightClickUp = function(world, entities, audio, callbacks) {
    this._bowHeldManual = false;
    if (this.bowDrawing) {
      return this._releaseBow(entities, audio);
    }
    return null;
  };

  Player.prototype._triggerFluidReaction = function(world, px, py, pz, isWaterBucket, existingBlock, audio) {
    var B = getBlocks();
    var fizzed = false;
    if (isWaterBucket) {
      if (existingBlock === B.LAVA) {
        world.setBlock(px, py, pz, B.OBSIDIAN, { recordMod: true });
        fizzed = true;
      } else {
        world.setBlock(px, py, pz, B.WATER, { recordMod: true });
        var dirsW = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
        for (var i = 0; i < 6; i++) {
          var nx = px + dirsW[i][0], ny = py + dirsW[i][1], nz = pz + dirsW[i][2];
          if (world.getBlock(nx, ny, nz) === B.LAVA) {
            world.setBlock(nx, ny, nz, B.OBSIDIAN, { recordMod: true });
            fizzed = true;
          }
        }
      }
    } else {
      if (existingBlock === B.WATER) {
        world.setBlock(px, py, pz, B.OBSIDIAN, { recordMod: true });
        fizzed = true;
      } else {
        world.setBlock(px, py, pz, B.LAVA, { recordMod: true });
        var dirsL = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
        var touchesWater = false;
        for (var j = 0; j < 6; j++) {
          if (world.getBlock(px + dirsL[j][0], py + dirsL[j][1], pz + dirsL[j][2]) === B.WATER) {
            touchesWater = true;
            break;
          }
        }
        if (touchesWater && world.getBlock(px, py, pz) === B.LAVA) {
          world.setBlock(px, py, pz, B.OBSIDIAN, { recordMod: true });
          fizzed = true;
        }
      }
    }
    if (fizzed) {
      playSound(audio, ['playFizz'], 'fizz');
    } else {
      playSound(audio, isWaterBucket ? ['playSplash'] : ['playPlace'], isWaterBucket ? 'splash' : 'place');
    }
    return fizzed;
  };

  Player.prototype.interact = function(world, entities, audio, callbacks) {
    var B = getBlocks();
    var I = getItems();
    var hit = this.targetHit || (world ? this.raycastBlock(world, this.getReach()) : null);
    var held = this.inventory ? this.inventory.getSelected() : null;
    var heldId = held ? held.id : 0;

    // 1. Block interactions (bypassed when sneaking so player can place on top of utility blocks)
    if (hit && !this.sneaking) {
      if (hit.blockId === B.CRAFTING_TABLE) {
        if (callbacks && typeof callbacks.onOpenUI === 'function') {
          callbacks.onOpenUI('crafting', { x: hit.x, y: hit.y, z: hit.z });
        }
        this.placeCooldown = 0.25;
        return { action: 'openUI', ui: 'crafting', pos: [hit.x, hit.y, hit.z] };
      }

      if (hit.blockId === B.FURNACE || hit.blockId === B.FURNACE_LIT) {
        var fe = world.getBlockEntity ? world.getBlockEntity(hit.x, hit.y, hit.z) : null;
        if (!fe && MC.Furnace) {
          fe = MC.Furnace.create();
          if (world.setBlockEntity) world.setBlockEntity(hit.x, hit.y, hit.z, fe);
        }
        if (callbacks && typeof callbacks.onOpenUI === 'function') {
          callbacks.onOpenUI('furnace', { x: hit.x, y: hit.y, z: hit.z, entity: fe });
        }
        this.placeCooldown = 0.25;
        return { action: 'openUI', ui: 'furnace', pos: [hit.x, hit.y, hit.z], entity: fe };
      }

      if (hit.blockId === B.CHEST) {
        var ce = world.getBlockEntity ? world.getBlockEntity(hit.x, hit.y, hit.z) : null;
        if (!ce && MC.Chest) {
          ce = MC.Chest.create();
          if (world.setBlockEntity) world.setBlockEntity(hit.x, hit.y, hit.z, ce);
        }
        if (callbacks && typeof callbacks.onOpenUI === 'function') {
          callbacks.onOpenUI('chest', { x: hit.x, y: hit.y, z: hit.z, entity: ce });
        }
        this.placeCooldown = 0.25;
        return { action: 'openUI', ui: 'chest', pos: [hit.x, hit.y, hit.z], entity: ce };
      }

      // Oak Door toggle (OAK_DOOR_CLOSED <-> OAK_DOOR_OPEN)
      if (hit.blockId === B.OAK_DOOR_CLOSED || hit.blockId === B.OAK_DOOR_OPEN) {
        var nextDoor = (hit.blockId === B.OAK_DOOR_CLOSED) ? B.OAK_DOOR_OPEN : B.OAK_DOOR_CLOSED;
        world.setBlock(hit.x, hit.y, hit.z, nextDoor, { recordMod: true });
        this.startSwing();
        playSound(audio, ['playDoor', 'playPlace'], 'door');
        this.placeCooldown = 0.25;
        return { action: 'toggleDoor', pos: [hit.x, hit.y, hit.z], open: nextDoor === B.OAK_DOOR_OPEN };
      }

      // Bed: set spawn point & sleep at night
      if (hit.blockId === B.BED) {
        var dim = (world && world.dimension) ? world.dimension : 'overworld';
        this.spawnPoint = { x: hit.x + 0.5, y: hit.y + 0.6, z: hit.z + 0.5, dimension: dim };
        this.spawnPos = { x: hit.x + 0.5, y: hit.y + 0.6, z: hit.z + 0.5 };
        this.startSwing();
        this.placeCooldown = 0.35;

        var isNight = false;
        if (callbacks) {
          if (typeof callbacks.isNight === 'function') {
            isNight = !!callbacks.isNight();
          } else if (callbacks.isNight !== undefined) {
            isNight = !!callbacks.isNight;
          } else if (typeof callbacks.dayTime === 'number' && isFinite(callbacks.dayTime)) {
            var dtNorm = ((callbacks.dayTime % 1) + 1) % 1;
            isNight = dtNorm >= 0.5;
          } else if (typeof callbacks.onSleep === 'function') {
            isNight = true;
          }
        }

        if (isNight) {
          if (callbacks && typeof callbacks.onSleep === 'function') {
            callbacks.onSleep(this);
          } else {
            this.sleepFade = 1.0;
            this.heal(4);
            playSound(audio, ['playSleep'], 'sleep');
          }
          return { action: 'sleep', pos: [hit.x, hit.y, hit.z], spawnPoint: this.spawnPoint };
        }

        if (callbacks && typeof callbacks.onMessage === 'function') {
          callbacks.onMessage('Spawn point set! (You can only sleep at night)');
        }
        return { action: 'setSpawn', pos: [hit.x, hit.y, hit.z], spawnPoint: this.spawnPoint };
      }

      if (hit.blockId === B.TNT) {
        world.setBlock(hit.x, hit.y, hit.z, B.AIR, { recordMod: true });
        if (entities) {
          if (typeof entities.spawnTNT === 'function') {
            entities.spawnTNT(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5);
          } else if (typeof entities.igniteTNT === 'function') {
            entities.igniteTNT(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5);
          }
        }
        if (heldId === I.FLINT_AND_STEEL && this.gameMode === 'survival' && this.inventory) {
          var tntDur = this.inventory.damageSelectedTool(1);
          if (tntDur.broken) {
            playSound(audio, ['playBreakTool', 'playBreak'], 'break');
          }
          playSound(audio, ['playFlint', 'playFuse'], 'flint');
        } else {
          playSound(audio, ['playFuse', 'playTNT', 'playIgnite'], 'fuse');
        }
        this.startSwing();
        this.placeCooldown = 0.25;
        return { action: 'igniteTNT', pos: [hit.x, hit.y, hit.z] };
      }
    }

    if (!held || !held.id) return null;
    var hInfo = getItemInfo(held.id);
    var maxY = (MC.CONST && MC.CONST.CHUNK_Y) ? MC.CONST.CHUNK_Y : 128;

    // 2. Empty Bucket: scoop Water or Lava via fluid-inclusive raycast
    if (held.id === I.BUCKET && world) {
      var fHit = this.raycastBlock(world, this.getReach(), true);
      if (fHit && (fHit.blockId === B.WATER || fHit.blockId === B.LAVA)) {
        var scoopedWater = fHit.blockId === B.WATER;
        var filledId = scoopedWater ? I.WATER_BUCKET : I.LAVA_BUCKET;
        world.setBlock(fHit.x, fHit.y, fHit.z, B.AIR, { recordMod: true });

        if (this.gameMode === 'survival' && this.inventory) {
          if (held.count <= 1) {
            this.inventory.setSlot(this.inventory.selectedSlot, { id: filledId, count: 1 });
          } else {
            this.inventory.consumeSelected(1);
            var leftover = this.inventory.addItem(filledId, 1);
            if (leftover > 0 && entities && typeof entities.spawnDrop === 'function') {
              entities.spawnDrop(this.x, this.y + 0.5, this.z, filledId, leftover);
            }
          }
        } else if (this.inventory && !this.inventory.hasItem(filledId, 1)) {
          this.inventory.addItem(filledId, 1);
        }

        this.startSwing();
        playSound(audio, scoopedWater ? ['playSplash'] : ['playFizz'], scoopedWater ? 'splash' : 'fizz');
        this.placeCooldown = 0.25;
        return {
          action: 'scoopFluid',
          fluid: scoopedWater ? 'water' : 'lava',
          pos: [fHit.x, fHit.y, fHit.z],
          itemId: filledId
        };
      }
      return null;
    }

    // 3. Water Bucket / Lava Bucket: place fluid & trigger water+lava reaction
    if ((held.id === I.WATER_BUCKET || held.id === I.LAVA_BUCKET) && hit && world) {
      var bpx = hit.placeX !== undefined ? hit.placeX : (hit.x + hit.nx);
      var bpy = hit.placeY !== undefined ? hit.placeY : (hit.y + hit.ny);
      var bpz = hit.placeZ !== undefined ? hit.placeZ : (hit.z + hit.nz);
      if (bpy < 0 || bpy >= maxY) return null;

      var existingAtBucket = world.getBlock(bpx, bpy, bpz);
      if (
        existingAtBucket !== B.AIR &&
        !isFluidBlock(existingAtBucket) &&
        existingAtBucket !== B.TALL_GRASS &&
        existingAtBucket !== B.FIRE
      ) {
        return null;
      }

      var isWaterB = (held.id === I.WATER_BUCKET);
      var reacted = this._triggerFluidReaction(world, bpx, bpy, bpz, isWaterB, existingAtBucket, audio);

      if (this.gameMode === 'survival' && this.inventory) {
        this.inventory.setSlot(this.inventory.selectedSlot, { id: I.BUCKET, count: 1 });
      }

      this.startSwing();
      this.placeCooldown = 0.25;
      return {
        action: 'placeFluid',
        fluid: isWaterB ? 'water' : 'lava',
        pos: [bpx, bpy, bpz],
        reacted: reacted
      };
    }

    // 4. Flint & Steel: ignite TNT, activate Nether Portal on Obsidian, or place Fire
    if (held.id === I.FLINT_AND_STEEL && hit && world) {
      if (hit.blockId === B.TNT) {
        world.setBlock(hit.x, hit.y, hit.z, B.AIR, { recordMod: true });
        if (entities) {
          if (typeof entities.spawnTNT === 'function') {
            entities.spawnTNT(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5);
          } else if (typeof entities.igniteTNT === 'function') {
            entities.igniteTNT(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5);
          }
        }
        if (this.gameMode === 'survival' && this.inventory) {
          var durT = this.inventory.damageSelectedTool(1);
          if (durT.broken) playSound(audio, ['playBreakTool', 'playBreak'], 'break');
        }
        this.startSwing();
        playSound(audio, ['playFlint', 'playFuse'], 'flint');
        this.placeCooldown = 0.25;
        return { action: 'igniteTNT', pos: [hit.x, hit.y, hit.z] };
      }

      var fpx = hit.placeX !== undefined ? hit.placeX : (hit.x + hit.nx);
      var fpy = hit.placeY !== undefined ? hit.placeY : (hit.y + hit.ny);
      var fpz = hit.placeZ !== undefined ? hit.placeZ : (hit.z + hit.nz);
      if (fpy < 0 || fpy >= maxY) return null;

      if (hit.blockId === B.OBSIDIAN && typeof world.tryActivatePortal === 'function') {
        var activated = world.tryActivatePortal(fpx, fpy, fpz);
        if (activated) {
          if (this.gameMode === 'survival' && this.inventory) {
            var durP = this.inventory.damageSelectedTool(1);
            if (durP.broken) playSound(audio, ['playBreakTool', 'playBreak'], 'break');
          }
          this.startSwing();
          playSound(audio, ['playPortal', 'playFlint'], 'portal');
          this.placeCooldown = 0.25;
          return { action: 'activatePortal', pos: [fpx, fpy, fpz] };
        }
      }

      var fireTarget = world.getBlock(fpx, fpy, fpz);
      if (fireTarget === B.AIR || fireTarget === B.TALL_GRASS) {
        world.setBlock(fpx, fpy, fpz, B.FIRE, { recordMod: true });
        if (this.gameMode === 'survival' && this.inventory) {
          var durF = this.inventory.damageSelectedTool(1);
          if (durF.broken) playSound(audio, ['playBreakTool', 'playBreak'], 'break');
        }
        this.startSwing();
        playSound(audio, ['playFlint'], 'flint');
        this.placeCooldown = 0.25;
        return { action: 'placeFire', pos: [fpx, fpy, fpz] };
      }
      return null;
    }

    // 5. Armor Quick-Equip on right-click
    var isHeldArmor = (MC.Registry && typeof MC.Registry.isArmor === 'function')
      ? MC.Registry.isArmor(held.id)
      : !!(hInfo && hInfo.armorSlot >= 0 && hInfo.armorSlot <= 3);
    if (isHeldArmor && this.inventory) {
      var equipFn = this.inventory.equipArmorFromSlot || this.inventory.equipArmor;
      if (typeof equipFn === 'function' && equipFn.call(this.inventory, this.inventory.selectedSlot)) {
        this.startSwing();
        playSound(audio, ['playClick', 'playPlace'], 'equip');
        this.placeCooldown = 0.25;
        return { action: 'equipArmor', itemId: held.id };
      }
    }

    // 6. Eat held food
    if (hInfo && hInfo.food > 0 && this.gameMode === 'survival' && this.hunger < this.maxHunger) {
      this.hunger = Math.min(this.maxHunger, this.hunger + hInfo.food);
      var satGain = (typeof hInfo.saturation === 'number' && hInfo.saturation > 0)
        ? hInfo.saturation
        : (hInfo.food * 0.6);
      this.saturation = Math.min(this.hunger, this.saturation + satGain);
      this.inventory.consumeSelected(1);
      this.startSwing();
      playSound(audio, ['playEat', 'playBurp'], 'eat');
      this.placeCooldown = 0.35;
      return { action: 'eat', itemId: held.id };
    }

    // 7. Place held block
    if (hit && hInfo && hInfo.isBlock) {
      var px = hit.placeX !== undefined ? hit.placeX : (hit.x + hit.nx);
      var py = hit.placeY !== undefined ? hit.placeY : (hit.y + hit.ny);
      var pz = hit.placeZ !== undefined ? hit.placeZ : (hit.z + hit.nz);

      if (hit.blockId === B.TALL_GRASS) {
        px = hit.x;
        py = hit.y;
        pz = hit.z;
      }

      if (py < 0 || py >= maxY) return null;

      var existing = world.getBlock(px, py, pz);
      if (existing !== B.AIR && !isFluidBlock(existing) && existing !== B.TALL_GRASS && existing !== B.FIRE) {
        return null;
      }

      if (!this._hasBlockSupport(world, held.id, px, py, pz, hit)) {
        return null;
      }

      var placeInfo = getBlockInfo(held.id);
      var isSolidPlace = placeInfo ? !!placeInfo.solid : true;
      if (isSolidPlace && this.overlapsBlock(px, py, pz, held.id)) {
        return null;
      }

      world.setBlock(px, py, pz, held.id, { recordMod: true });

      if (held.id === B.FURNACE && MC.Furnace && world.setBlockEntity) {
        world.setBlockEntity(px, py, pz, MC.Furnace.create());
      } else if (held.id === B.CHEST && MC.Chest && world.setBlockEntity) {
        world.setBlockEntity(px, py, pz, MC.Chest.create());
      }

      if (this.gameMode === 'survival') {
        this.inventory.consumeSelected(1);
      }

      this.startSwing();
      playSound(audio, ['playPlace', 'playStep'], 'place', placeInfo ? placeInfo.material : null);
      this.placeCooldown = 0.22;
      return { action: 'place', pos: [px, py, pz], blockId: held.id };
    }

    return null;
  };

  Player.prototype.tryInteractOrPlace = Player.prototype.interact;

  // =========================================================================
  // Main Tick Update
  // =========================================================================
  Player.prototype.update = function(dt, input, world, entities, audio, callbacks) {
    if (!world) return null;
    if (!isFinite(dt) || dt <= 0) return null;
    if (dt > 0.1) dt = 0.1;

    this.elapsedTime += dt;
    input = input || {};

    if (input.lookDx || input.lookDy) {
      this.look(input.lookDx || 0, input.lookDy || 0);
    }

    // Update hand swing animation
    if (this.swinging) {
      this.swingProgress += dt * 4.5;
      if (this.swingProgress >= 1.0) {
        this.swingProgress = 0;
        this.swinging = false;
      }
    }

    if (this.dead) {
      this._decayCameraEffects(dt);
      this.targetHit = null;
      this.targetBlock = null;
      this.crackStage = -1;
      this.bowDrawing = false;
      this.bowCharge = 0;
      this._bowHeldManual = false;
      return null;
    }

    // Normalize input axes & buttons
    var moveF = 0;
    var moveR = 0;
    if (input.moveForward !== undefined) {
      moveF = input.moveForward;
    } else {
      if (input.forward || input.w) moveF += 1;
      if (input.back || input.s) moveF -= 1;
    }
    if (input.moveRight !== undefined) {
      moveR = input.moveRight;
    } else {
      if (input.right || input.d) moveR += 1;
      if (input.left || input.a) moveR -= 1;
    }

    var jumpDown = !!(input.jump || input.space);
    var sneakDown = !!(input.sneak || input.crouch || input.shift);
    var sprintReq = !!(input.sprint || input.ctrl);

    var attackDown = !!(input.attack || input.mine || input.leftDown || input.mouseLeft);
    var attackJustPressed = !!(
      input.attackJustPressed ||
      input.leftJustPressed ||
      input.mineJustPressed ||
      (attackDown && !this._prevAttackDown)
    );
    this._prevAttackDown = attackDown;

    var useDown = !!(input.use || input.place || input.rightDown || input.mouseRight);
    var useJustPressed = !!(
      input.useJustPressed ||
      input.rightJustPressed ||
      input.placeJustPressed ||
      (useDown && !this._prevUseDown)
    );
    this._prevUseDown = useDown;

    // Creative double-tap Space toggles flying
    var jumpJustPressed = jumpDown && !this.spaceWasDown;
    this.spaceWasDown = jumpDown;
    if (jumpJustPressed && this.gameMode === 'creative') {
      if (this.elapsedTime - this.lastSpaceTime <= DOUBLE_TAP_WINDOW) {
        this.flying = !this.flying;
        this.vy = 0;
        this.fallDistance = 0;
        this.lastSpaceTime = -10;
      } else {
        this.lastSpaceTime = this.elapsedTime;
      }
    }

    // Sample water, lava, ladder state
    this._sampleEnvironment(world);

    this.sneaking = sneakDown && !this.flying;
    var canSprint = (this.gameMode === 'creative' || this.hunger > 6) && !this.sneaking && !this.bowDrawing && moveF > 0;
    this.sprinting = sprintReq && canSprint;

    // Smooth eye height transition for crouching (exponential lerp)
    var targetEye = this.sneaking ? CROUCH_EYE_HEIGHT : EYE_HEIGHT;
    var eyeLerp = 1 - Math.exp(-16 * dt);
    this.currentEyeHeight += (targetEye - this.currentEyeHeight) * eyeLerp;
    this.eyeHeight = this.currentEyeHeight;

    // Desired horizontal wish vector in XZ plane (matches camera yaw convention)
    var fwdX = Math.sin(this.yaw);
    var fwdZ = -Math.cos(this.yaw);
    var rightX = Math.cos(this.yaw);
    var rightZ = Math.sin(this.yaw);

    var wishX = fwdX * moveF + rightX * moveR;
    var wishZ = fwdZ * moveF + rightZ * moveR;
    var wishLen = Math.sqrt(wishX * wishX + wishZ * wishZ);
    if (wishLen > 1e-6) {
      wishX /= wishLen;
      wishZ /= wishLen;
    }

    var targetSpeed;
    if (this.flying) {
      targetSpeed = this.sprinting ? FLY_SPRINT_SPEED : FLY_SPEED;
    } else if (this.inLava) {
      targetSpeed = LAVA_SPEED;
    } else if (this.inWater) {
      targetSpeed = SWIM_SPEED;
    } else if (this.sneaking) {
      targetSpeed = SNEAK_SPEED;
    } else if (this.sprinting) {
      targetSpeed = SPRINT_SPEED;
    } else {
      targetSpeed = WALK_SPEED;
    }
    if (this.bowDrawing && !this.flying) {
      targetSpeed *= 0.45;
    }

    var accel = this.flying ? 12.0 : (this.onGround ? 18.0 : (this.inWater || this.inLava ? 7.0 : 5.0));
    var blend = Math.min(1.0, accel * dt);
    this.vx += (wishX * targetSpeed - this.vx) * blend;
    this.vz += (wishZ * targetSpeed - this.vz) * blend;
    if (wishLen < 1e-6 && Math.abs(this.vx) < 0.01) this.vx = 0;
    if (wishLen < 1e-6 && Math.abs(this.vz) < 0.01) this.vz = 0;

    // Vertical physics
    if (this.flying) {
      var targetVy = 0;
      if (jumpDown) targetVy += FLY_VERT_SPEED;
      if (sneakDown) targetVy -= FLY_VERT_SPEED;
      this.vy += (targetVy - this.vy) * Math.min(1.0, 12.0 * dt);
      this.fallDistance = 0;
    } else if (this.onLadder) {
      if (jumpDown || moveF > 0) {
        this.vy = LADDER_UP_SPEED;
      } else if (sneakDown) {
        this.vy = 0;
      } else {
        this.vy = LADDER_DOWN_SPEED;
      }
      this.fallDistance = 0;
    } else if (this.inWater) {
      if (jumpDown) {
        if (!this.headInWater) {
          this.vy = Math.max(this.vy, 5.8);
        } else {
          this.vy += (3.6 - this.vy) * Math.min(1.0, 10.0 * dt);
        }
      } else if (sneakDown) {
        this.vy += (-3.2 - this.vy) * Math.min(1.0, 8.0 * dt);
      } else {
        this.vy -= GRAVITY * 0.22 * dt;
        if (this.vy < -2.6) this.vy = -2.6;
      }
      this.fallDistance = 0;
    } else if (this.inLava) {
      if (jumpDown) {
        this.vy += (2.2 - this.vy) * Math.min(1.0, 6.0 * dt);
      } else {
        this.vy -= GRAVITY * 0.18 * dt;
        if (this.vy < -1.8) this.vy = -1.8;
      }
      this.fallDistance = 0;
    } else {
      if (jumpDown && this.onGround) {
        this.vy = JUMP_VEL;
        this.onGround = false;
        this.addExhaustion(this.sprinting ? 0.2 : 0.05);
      }
      this.vy -= GRAVITY * dt;
      if (this.vy < -55.0) this.vy = -55.0;
    }

    var prevX = this.x;
    var prevY = this.y;
    var prevZ = this.z;

    this.moveAndCollide(world, this.vx * dt, this.vy * dt, this.vz * dt);

    // Re-check water entry after movement (prevents fall damage when landing into water)
    var landedY = this.y;
    var dyActual = landedY - prevY;
    var nowInWater = !!(world.isWater && world.isWater(Math.floor(this.x), Math.floor(this.y + 0.1), Math.floor(this.z)));
    if (nowInWater) {
      this.inWater = true;
      this.fallDistance = 0;
    }

    // Fall distance tracking & landing damage
    if (!this.flying && !this.onLadder && !this.inWater && !this.inLava) {
      if (dyActual < 0) {
        this.fallDistance += -dyActual;
      } else if (dyActual > 0) {
        this.fallDistance = 0;
      }
      if (this.onGround) {
        if (this.fallDistance > 3.0) {
          var fallDmg = Math.floor(this.fallDistance - 3.0);
          if (fallDmg > 0) {
            this.damage(fallDmg, 'fall', audio);
          }
        }
        this.fallDistance = 0;
      }
    } else {
      this.fallDistance = 0;
    }

    // Horizontal distance moved -> footsteps, exhaustion & hand bobbing
    var moveDx = this.x - prevX;
    var moveDz = this.z - prevZ;
    var horizDist = Math.sqrt(moveDx * moveDx + moveDz * moveDz);
    var horizSpeed = dt > 0 ? (horizDist / dt) : 0;

    if (this.onGround && !this.flying && horizDist > 1e-4) {
      if (this.sprinting) {
        this.addExhaustion(horizDist * 0.1);
      } else {
        this.addExhaustion(horizDist * 0.01);
      }
      this.stepDist += horizDist;
      if (this.stepDist >= 1.8) {
        this.stepDist = 0;
        var belowId = world.getBlock(Math.floor(this.x), Math.floor(this.y - 0.1), Math.floor(this.z));
        var belowInfo = getBlockInfo(belowId);
        playSound(audio, ['playStep', 'playFootstep'], 'step', belowInfo ? belowInfo.material : null);
      }
    }

    // First-person hand walk bobbing
    if (this.onGround && !this.flying && horizSpeed > 0.2) {
      this.walkPhase += dt * horizSpeed * 2.1;
      var targetAmp = Math.min(1.0, horizSpeed / SPRINT_SPEED);
      this.walkAmp += (targetAmp - this.walkAmp) * Math.min(1.0, dt * 10.0);
    } else {
      this.walkAmp += (0 - this.walkAmp) * Math.min(1.0, dt * 10.0);
    }
    this.bobX = Math.sin(this.walkPhase) * 0.04 * this.walkAmp;
    this.bobY = -Math.abs(Math.cos(this.walkPhase)) * 0.035 * this.walkAmp;

    // Survival status ticks (drowning, lava, fire, regen, starvation, damage tilt)
    this._updateSurvivalStats(dt, audio);

    // Nether portal charge & dimension travel
    this._updatePortal(dt, world, audio, callbacks);

    // Voxel raycast for target block
    this.targetHit = this.raycastBlock(world, this.getReach());
    this.targetBlock = this.targetHit ? [this.targetHit.x, this.targetHit.y, this.targetHit.z] : null;

    // Left-click: combat & progressive mining
    this._updateMiningAndCombat(dt, attackDown, attackJustPressed, world, entities, audio);

    // Right-click: Bow draw/release OR interact / eat / place
    if (this.placeCooldown > 0) this.placeCooldown = Math.max(0, this.placeCooldown - dt);
    var interactResult = null;
    var I = getItems();
    var heldSel = this.inventory ? this.inventory.getSelected() : null;
    var holdingBow = !!(heldSel && heldSel.id === I.BOW);
    var bowUseDown = useDown || this._bowHeldManual;
    var targetingInteractive = !!(this.targetHit && !this.sneaking && isInteractiveBlock(this.targetHit.blockId));

    if (holdingBow && !this.dead) {
      var canDraw = this._canDrawBow();
      if (bowUseDown && canDraw && (this.bowDrawing || !targetingInteractive)) {
        this.bowDrawing = true;
        this.bowCharge = Math.min(1, this.bowCharge + dt / 0.85);
      } else if (!bowUseDown && this.bowDrawing) {
        interactResult = this._releaseBow(entities, audio);
      } else if (this.bowDrawing && !canDraw) {
        this.bowDrawing = false;
        this.bowCharge = 0;
        this._bowHeldManual = false;
      } else if (targetingInteractive && (useJustPressed || (useDown && this.placeCooldown <= 0)) && this.placeCooldown <= 0) {
        interactResult = this.interact(world, entities, audio, callbacks);
      }
    } else {
      if (this.bowDrawing) {
        this.bowDrawing = false;
        this.bowCharge = 0;
        this._bowHeldManual = false;
      }
      if ((useJustPressed || (useDown && this.placeCooldown <= 0)) && !this.dead) {
        if (this.placeCooldown <= 0) {
          interactResult = this.interact(world, entities, audio, callbacks);
        }
      }
    }

    return interactResult;
  };

  // =========================================================================
  // Serialization
  // =========================================================================
  Player.prototype.serialize = function() {
    return {
      x: this.x,
      y: this.y,
      z: this.z,
      yaw: this.yaw,
      pitch: this.pitch,
      health: this.health,
      hunger: this.hunger,
      saturation: this.saturation,
      air: this.air,
      dead: this.dead,
      gameMode: this.gameMode,
      flying: this.flying,
      xpLevel: this.xpLevel,
      xpProgress: this.xpProgress,
      xpTotal: this.xpTotal,
      spawnPos: {
        x: this.spawnPos.x,
        y: this.spawnPos.y,
        z: this.spawnPos.z
      },
      spawnPoint: this.spawnPoint ? {
        x: this.spawnPoint.x,
        y: this.spawnPoint.y,
        z: this.spawnPoint.z,
        dimension: this.spawnPoint.dimension || 'overworld'
      } : null,
      inventory: this.inventory ? this.inventory.serialize() : null
    };
  };

  Player.prototype.deserialize = function(data) {
    if (!data || typeof data !== 'object') return this;
    if (typeof data.x === 'number' && isFinite(data.x)) this.x = data.x;
    if (typeof data.y === 'number' && isFinite(data.y)) this.y = data.y;
    if (typeof data.z === 'number' && isFinite(data.z)) this.z = data.z;
    if (typeof data.yaw === 'number' && isFinite(data.yaw)) this.yaw = data.yaw;
    if (typeof data.pitch === 'number' && isFinite(data.pitch)) this.pitch = data.pitch;
    if (typeof data.health === 'number' && isFinite(data.health)) {
      this.health = Math.max(0, Math.min(this.maxHealth, data.health));
    }
    if (typeof data.hunger === 'number' && isFinite(data.hunger)) {
      this.hunger = Math.max(0, Math.min(this.maxHunger, data.hunger));
    }
    if (typeof data.saturation === 'number' && isFinite(data.saturation)) {
      this.saturation = Math.max(0, Math.min(this.maxHunger, data.saturation));
    }
    if (typeof data.air === 'number' && isFinite(data.air)) {
      this.air = Math.max(0, Math.min(this.maxAir, data.air));
    }
    this.dead = !!data.dead || this.health <= 0;
    this.gameMode = data.gameMode === 'creative' ? 'creative' : 'survival';
    this.flying = this.gameMode === 'creative' && !!data.flying;
    this.xpLevel = (typeof data.xpLevel === 'number' && isFinite(data.xpLevel))
      ? Math.max(0, Math.floor(data.xpLevel))
      : 0;
    this.xpProgress = (typeof data.xpProgress === 'number' && isFinite(data.xpProgress))
      ? Math.max(0, Math.min(0.999999, data.xpProgress))
      : 0;
    this.xpTotal = (typeof data.xpTotal === 'number' && isFinite(data.xpTotal))
      ? Math.max(0, data.xpTotal)
      : 0;
    if (data.spawnPos && typeof data.spawnPos === 'object') {
      this.spawnPos = {
        x: typeof data.spawnPos.x === 'number' ? data.spawnPos.x : this.x,
        y: typeof data.spawnPos.y === 'number' ? data.spawnPos.y : this.y,
        z: typeof data.spawnPos.z === 'number' ? data.spawnPos.z : this.z
      };
    }
    if (data.spawnPoint && typeof data.spawnPoint === 'object') {
      this.spawnPoint = {
        x: typeof data.spawnPoint.x === 'number' ? data.spawnPoint.x : this.x,
        y: typeof data.spawnPoint.y === 'number' ? data.spawnPoint.y : this.y,
        z: typeof data.spawnPoint.z === 'number' ? data.spawnPoint.z : this.z,
        dimension: typeof data.spawnPoint.dimension === 'string' ? data.spawnPoint.dimension : 'overworld'
      };
    } else {
      this.spawnPoint = null;
    }
    if (data.inventory && this.inventory) {
      this.inventory.deserialize(data.inventory);
    }
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this.fallDistance = 0;
    this.miningBlock = null;
    this.miningProgress = 0;
    this.crackStage = -1;
    this.damageTilt = 0;
    this.sleepFade = 0;
    this.bowDrawing = false;
    this.bowCharge = 0;
    this._bowHeldManual = false;
    this.fireTimer = 0;
    this.portalTimer = 0;
    this.portalCooldown = 0;
    this.portalAlpha = 0;
    this.currentEyeHeight = EYE_HEIGHT;
    this.eyeHeight = EYE_HEIGHT;
    return this;
  };

  MC.Player = Player;
})(window.MC = window.MC || {});
