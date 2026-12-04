(function (MC) {
  'use strict';

  var TWO_PI = Math.PI * 2;
  var DEG_TO_RAD = Math.PI / 180;

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function safeNum(v, fallback) {
    return (typeof v === 'number' && isFinite(v)) ? v : fallback;
  }

  function callHook(obj, names, args) {
    if (!obj) return false;
    for (var i = 0; i < names.length; i++) {
      var fn = obj[names[i]];
      if (typeof fn === 'function') {
        try {
          fn.apply(obj, args || []);
          return true;
        } catch (_) {}
      }
    }
    return false;
  }

  // =========================================================================
  // 1. Java 1.9+ Weapon Attack Speeds & Cooldown Math
  // =========================================================================

  var ATTACK_SPEEDS = {
    sword: 1.6,
    pickaxe: 1.2,
    shovel: 1.0,
    axe: 0.9,
    axe_wood: 0.8,
    axe_stone: 0.8,
    axe_iron: 0.9,
    axe_gold: 1.0,
    axe_diamond: 1.0,
    axe_netherite: 1.0,
    hoe_wood: 1.0,
    hoe_stone: 2.0,
    hoe_iron: 3.0,
    hoe_gold: 1.0,
    hoe_diamond: 4.0,
    hoe_netherite: 4.0,
    fist: 4.0,
    other: 4.0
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
    sonic_boom: true
  };

  var BOW_FULL_DRAW_SEC = 1.0;
  var BOW_MAX_FOV_ZOOM = 0.10; // -10% FOV at full draw
  var EAT_DURATION_SEC = 1.6;
  var EAT_CRUNCH_INTERVAL_SEC = 0.25;
  var SHIELD_DISABLE_SEC = 5.0;
  var SHIELD_MOVE_MULT = 0.30;
  var CRIT_MIN_VY = -0.05;
  var CRIT_MIN_CHARGE = 0.90;
  var CRIT_DAMAGE_MULT = 1.5;
  var SWEEP_RADIUS = 1.5;
  var SWEEP_MIN_CHARGE = 0.90;
  var WALK_SPEED_REF = 4.317;
  var DAMAGE_TILT_DEG = 6.0;

  var XP_SPLIT_VALUES = [2477, 1237, 617, 307, 149, 73, 37, 17, 7, 3, 1];

  function resolveItemMeta(itemOrId) {
    if (itemOrId == null) return null;

    if (typeof itemOrId === 'string') {
      var low = itemOrId.toLowerCase();
      var type = 'other';
      if (low.indexOf('sword') >= 0) type = 'sword';
      else if (low.indexOf('pickaxe') >= 0) type = 'pickaxe';
      else if (low.indexOf('axe') >= 0) type = 'axe';
      else if (low.indexOf('shovel') >= 0 || low.indexOf('spade') >= 0) type = 'shovel';
      else if (low.indexOf('hoe') >= 0) type = 'hoe';
      else if (low.indexOf('bow') >= 0) type = 'bow';
      else if (low.indexOf('shield') >= 0) type = 'shield';

      var tier = 0;
      var material = '';
      if (low.indexOf('wood') >= 0) { tier = 1; material = 'wood'; }
      else if (low.indexOf('stone') >= 0) { tier = 2; material = 'stone'; }
      else if (low.indexOf('gold') >= 0) { tier = 2; material = 'gold'; }
      else if (low.indexOf('iron') >= 0) { tier = 3; material = 'iron'; }
      else if (low.indexOf('diamond') >= 0) { tier = 4; material = 'diamond'; }
      else if (low.indexOf('netherite') >= 0) { tier = 5; material = 'netherite'; }

      return { id: 0, name: itemOrId, toolType: type, toolTier: tier, material: material };
    }

    if (typeof itemOrId === 'number') {
      if (MC.Registry && typeof MC.Registry.getItemInfo === 'function') {
        var info = MC.Registry.getItemInfo(itemOrId);
        if (info) return info;
      }
      return { id: itemOrId, toolType: 'other', toolTier: 0 };
    }

    if (typeof itemOrId === 'object') {
      if (itemOrId.toolType || itemOrId.attackSpeed) return itemOrId;
      if (typeof itemOrId.id === 'number' && MC.Registry && typeof MC.Registry.getItemInfo === 'function') {
        var regInfo = MC.Registry.getItemInfo(itemOrId.id);
        if (regInfo) return regInfo;
      }
      if (typeof itemOrId.name === 'string') return resolveItemMeta(itemOrId.name);
      return itemOrId;
    }

    return null;
  }

  function getAttackSpeed(itemOrId) {
    var meta = resolveItemMeta(itemOrId);
    if (!meta) return ATTACK_SPEEDS.fist;
    if (typeof meta.attackSpeed === 'number' && isFinite(meta.attackSpeed) && meta.attackSpeed > 0) {
      return meta.attackSpeed;
    }

    var toolType = (meta.toolType || '').toLowerCase();
    var nameLow = (meta.name || '').toLowerCase();
    var tier = safeNum(meta.toolTier, 0);
    var mat = (meta.material || '').toLowerCase();

    if (toolType === 'sword') return ATTACK_SPEEDS.sword;
    if (toolType === 'pickaxe') return ATTACK_SPEEDS.pickaxe;
    if (toolType === 'shovel') return ATTACK_SPEEDS.shovel;

    if (toolType === 'axe') {
      if (mat === 'gold' || nameLow.indexOf('gold') >= 0) return ATTACK_SPEEDS.axe_gold;
      if (mat === 'wood' || nameLow.indexOf('wood') >= 0 || tier === 1) return ATTACK_SPEEDS.axe_wood;
      if (mat === 'stone' || nameLow.indexOf('stone') >= 0 || tier === 2) return ATTACK_SPEEDS.axe_stone;
      if (mat === 'iron' || nameLow.indexOf('iron') >= 0 || tier === 3) return ATTACK_SPEEDS.axe_iron;
      if (mat === 'diamond' || mat === 'netherite' || nameLow.indexOf('diamond') >= 0 || nameLow.indexOf('netherite') >= 0 || tier >= 4) {
        return ATTACK_SPEEDS.axe_diamond;
      }
      return ATTACK_SPEEDS.axe;
    }

    if (toolType === 'hoe') {
      if (mat === 'gold' || nameLow.indexOf('gold') >= 0) return ATTACK_SPEEDS.hoe_gold;
      if (tier === 1) return ATTACK_SPEEDS.hoe_wood;
      if (tier === 2) return ATTACK_SPEEDS.hoe_stone;
      if (tier === 3) return ATTACK_SPEEDS.hoe_iron;
      if (tier >= 4) return ATTACK_SPEEDS.hoe_diamond;
      return ATTACK_SPEEDS.hoe_wood;
    }

    return ATTACK_SPEEDS.fist;
  }

  function getCooldownDuration(itemOrId) {
    return 1.0 / getAttackSpeed(itemOrId);
  }

  function computeDamageMultiplier(chargeProgress) {
    var p = clamp(safeNum(chargeProgress, 0), 0, 1);
    return 0.2 + p * p * 0.8;
  }

  function isSwordItem(itemOrId) {
    var meta = resolveItemMeta(itemOrId);
    return !!(meta && String(meta.toolType || '').toLowerCase() === 'sword');
  }

  function isAxeItem(itemOrId) {
    var meta = resolveItemMeta(itemOrId);
    return !!(meta && String(meta.toolType || '').toLowerCase() === 'axe');
  }

  function isShieldItem(itemOrId) {
    if (itemOrId == null) return false;
    var items = MC.ITEMS || {};
    if (typeof itemOrId === 'number' && items.SHIELD && itemOrId === items.SHIELD) return true;
    if (typeof itemOrId === 'object' && items.SHIELD && itemOrId.id === items.SHIELD) return true;
    var meta = resolveItemMeta(itemOrId);
    return !!(meta && String(meta.toolType || '').toLowerCase() === 'shield');
  }

  function isBowItem(itemOrId) {
    if (itemOrId == null) return false;
    var items = MC.ITEMS || {};
    if (typeof itemOrId === 'number' && items.BOW && itemOrId === items.BOW) return true;
    if (typeof itemOrId === 'object' && items.BOW && itemOrId.id === items.BOW) return true;
    var meta = resolveItemMeta(itemOrId);
    return !!(meta && String(meta.toolType || '').toLowerCase() === 'bow');
  }

  function getCrosshairIndicatorState(progress, targetInRange) {
    var p = clamp(safeNum(progress, 1), 0, 1);
    var isFull = p >= 0.999;
    return {
      visible: !isFull,
      progress: p,
      width: 16,
      height: 4,
      offsetY: 12,
      filledPixels: Math.round(p * 16),
      showReadyCross: isFull && !!targetInRange
    };
  }

  function renderCrosshairIndicator(ctx, centerX, centerY, state) {
    if (!ctx || !state) return false;
    if (!state.visible && !state.showReadyCross) return false;
    var w = state.width || 16;
    var h = state.height || 4;
    var x = Math.round(centerX - w * 0.5);
    var y = Math.round(centerY + (state.offsetY || 12));

    if (state.visible) {
      ctx.save();
      ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
      ctx.fillRect(x - 1, y - 1, w + 2, h + 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
      ctx.fillRect(x, y, w, h);
      var fillW = clamp(Math.round(state.progress * w), 0, w);
      if (fillW > 0) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(x, y, fillW, h);
      }
      ctx.restore();
      return true;
    }

    if (state.showReadyCross) {
      ctx.save();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
      ctx.fillRect(Math.round(centerX - 1), y, 2, 5);
      ctx.fillRect(Math.round(centerX - 3), y + 2, 6, 1);
      ctx.restore();
      return true;
    }
    return false;
  }

  // =========================================================================
  // 2. Critical Hit, Sprint Knockback & Sword Sweep Pure Helpers
  // =========================================================================

  function checkCriticalHit(playerState, chargeProgress) {
    if (!playerState) return false;
    var charge = safeNum(chargeProgress, 1);
    if (charge < CRIT_MIN_CHARGE) return false;
    if (playerState.onGround) return false;
    if (playerState.inWater || playerState.inLava) return false;
    if (playerState.onLadder) return false;
    if (playerState.flying || playerState.gliding) return false;
    if (playerState.ridingBoat || playerState.ridingMinecart) return false;
    return safeNum(playerState.vy, 0) < CRIT_MIN_VY;
  }

  function canSweepAttack(playerState, itemOrId, chargeProgress) {
    if (!playerState) return false;
    if (!isSwordItem(itemOrId)) return false;
    if (safeNum(chargeProgress, 0) < SWEEP_MIN_CHARGE) return false;
    if (!playerState.onGround) return false;
    if (playerState.sprinting) return false;
    if (playerState.inWater || playerState.inLava || playerState.onLadder) return false;
    if (playerState.flying || playerState.gliding) return false;
    var horizSpeed = Math.hypot(safeNum(playerState.vx, 0), safeNum(playerState.vz, 0));
    return horizSpeed <= WALK_SPEED_REF * 1.15;
  }

  function isHostileMob(mob) {
    if (!mob) return false;
    if (mob.alive === false || mob.dead === true) return false;
    if (typeof mob.hostile === 'boolean') return mob.hostile;
    if (typeof mob.passive === 'boolean') return !mob.passive;
    return true;
  }

  function findSweepTargets(target, mobs, radius, opts) {
    var out = [];
    if (!target || !Array.isArray(mobs) || mobs.length === 0) return out;
    var r = safeNum(radius, SWEEP_RADIUS);
    var rSq = r * r;
    var tx = safeNum(target.x, 0);
    var ty = safeNum(target.y, 0);
    var tz = safeNum(target.z, 0);
    var includePassive = !!(opts && opts.includePassive);

    for (var i = 0; i < mobs.length; i++) {
      var m = mobs[i];
      if (!m || m === target) continue;
      if (m.alive === false || m.dead === true) continue;
      if (!includePassive && !isHostileMob(m)) continue;
      var dx = safeNum(m.x, 0) - tx;
      var dy = safeNum(m.y, 0) - ty;
      var dz = safeNum(m.z, 0) - tz;
      var dSq = dx * dx + dy * dy + dz * dz;
      if (dSq <= rSq) {
        out.push(m);
      }
    }
    return out;
  }

  // =========================================================================
  // 3. Bow Draw Velocity & FOV Curve Helpers
  // =========================================================================

  function computeBowPower(drawProgress) {
    var f = clamp(safeNum(drawProgress, 0), 0, 1);
    var power = (f * f + f * 2.0) / 3.0;
    return clamp(power, 0, 1);
  }

  function computeBowFovMultiplier(drawProgress) {
    var f = clamp(safeNum(drawProgress, 0), 0, 1);
    return 1.0 - BOW_MAX_FOV_ZOOM * f;
  }

  function computeArrowStats(drawProgress, powerEnchantLevel) {
    var f = clamp(safeNum(drawProgress, 0), 0, 1);
    var power = computeBowPower(f);
    var isCritArrow = f >= 0.999;
    var speed = 8.0 + 42.0 * power;
    var baseDmg = 2.0 + 7.0 * power;
    var pLvl = Math.max(0, Math.floor(safeNum(powerEnchantLevel, 0)));
    if (pLvl > 0) {
      baseDmg = baseDmg * (1.0 + 0.25 * (pLvl + 1));
    }
    if (isCritArrow) {
      baseDmg += 2.0;
    }
    return {
      charge: f,
      power: power,
      speed: speed,
      damage: Math.round(baseDmg * 10) / 10,
      isCritArrow: isCritArrow,
      critTrail: isCritArrow
    };
  }

  // =========================================================================
  // 4. CombatController — Stateful Per-Player Java Combat Polish
  // =========================================================================

  function CombatController(opts) {
    var o = opts || {};
    // Attack cooldown
    this.activeItem = o.initialItem || null;
    this.attackSpeed = getAttackSpeed(this.activeItem);
    this.cooldownDuration = 1.0 / this.attackSpeed;
    this.cooldownElapsed = this.cooldownDuration;
    this.lastSlot = safeNum(o.initialSlot, 0);

    // Sprint-attack reset timer
    this.sprintResetTimer = 0;

    // Shield state
    this.isBlocking = false;
    this.shieldRaise = 0;
    this.shieldDisabledTimer = 0;

    // Bow state
    this.bowDrawing = false;
    this.bowDrawTime = 0;
    this.bowDrawProgress = 0;
    this._smoothFovMult = 1.0;

    // Eating / drinking state
    this.isConsuming = false;
    this.isDrinking = false;
    this.consumeItem = null;
    this.consumeTimer = 0;
    this.consumeProgress = 0;
    this._consumeTickAccum = 0;

    // Directional damage camera tilt & hurt tint pulse
    this.damageTiltDeg = 0;
    this.hurtTintAlpha = 0;
    this._tiltFlipSign = 1;
  }

  CombatController.prototype.setActiveWeapon = function (itemOrId, resetIfChanged) {
    var nextSpeed = getAttackSpeed(itemOrId);
    var nextDur = 1.0 / nextSpeed;
    var changed = (itemOrId !== this.activeItem);
    this.activeItem = itemOrId;
    this.attackSpeed = nextSpeed;
    this.cooldownDuration = nextDur;
    if (resetIfChanged && changed) {
      this.cooldownElapsed = 0;
    } else if (this.cooldownElapsed > this.cooldownDuration) {
      this.cooldownElapsed = this.cooldownDuration;
    }
  };

  CombatController.prototype.onHotbarSlotChange = function (newSlot, newItemOrId) {
    if (newSlot === this.lastSlot) return false;
    this.lastSlot = newSlot;
    this.activeItem = newItemOrId;
    this.attackSpeed = getAttackSpeed(newItemOrId);
    this.cooldownDuration = 1.0 / this.attackSpeed;
    this.cooldownElapsed = 0;
    // Switching items cancels bow draw, shield block, and eating
    this.bowDrawing = false;
    this.bowDrawTime = 0;
    this.bowDrawProgress = 0;
    this.isBlocking = false;
    this.cancelConsume();
    return true;
  };

  CombatController.prototype.resetCooldown = function (itemOrId) {
    if (itemOrId !== undefined) {
      this.activeItem = itemOrId;
      this.attackSpeed = getAttackSpeed(itemOrId);
      this.cooldownDuration = 1.0 / this.attackSpeed;
    }
    this.cooldownElapsed = 0;
  };

  CombatController.prototype.getChargeProgress = function () {
    if (this.cooldownDuration <= 1e-6) return 1.0;
    return clamp(this.cooldownElapsed / this.cooldownDuration, 0, 1);
  };

  CombatController.prototype.getDamageMultiplier = function (progressOverride) {
    var p = (progressOverride !== undefined) ? progressOverride : this.getChargeProgress();
    return computeDamageMultiplier(p);
  };

  CombatController.prototype.getCrosshairState = function (targetInRange) {
    return getCrosshairIndicatorState(this.getChargeProgress(), targetInRange);
  };

  // --- Melee Attack Resolution (Cooldown + Crit + Sprint KB + Sword Sweep) ---
  CombatController.prototype.resolveMeleeAttack = function (params) {
    var p = params || {};
    var player = p.player || {};
    var target = p.target || null;
    var item = p.item !== undefined ? p.item : this.activeItem;
    var audio = p.audio || null;
    var atmosphere = p.atmosphere || null;
    var entities = p.entities || null;

    var charge = (typeof p.chargeOverride === 'number') ? clamp(p.chargeOverride, 0, 1) : this.getChargeProgress();
    var chargeMult = computeDamageMultiplier(charge);

    var meta = resolveItemMeta(item);
    var baseDmg = (typeof p.baseDamage === 'number' && isFinite(p.baseDamage))
      ? p.baseDamage
      : ((meta && typeof meta.damage === 'number' && meta.damage > 0) ? meta.damage : 1.0);

    var scaledDmg = baseDmg * chargeMult;

    // 1. Critical hit check
    var isCrit = checkCriticalHit(player, charge);
    if (isCrit) {
      scaledDmg *= CRIT_DAMAGE_MULT;
    }

    // 2. Sprint knockback (extra horizontal impulse + brief sprint reset)
    var sprintKnockback = !!(player.sprinting && charge >= 0.9);
    var fwd = p.forward || [
      Math.sin(safeNum(player.yaw, 0)),
      0,
      -Math.cos(safeNum(player.yaw, 0))
    ];
    var fLen = Math.hypot(fwd[0], fwd[2]) || 1.0;
    var fx = fwd[0] / fLen;
    var fz = fwd[2] / fLen;

    var kbEnchant = Math.max(0, safeNum(p.knockbackLevel, 0));
    var kbHoriz = (1.0 + kbEnchant * 0.75 + (sprintKnockback ? 0.85 : 0.0)) * (0.4 + 0.6 * charge);
    var kbVert = sprintKnockback ? 0.42 : 0.32;
    var knockbackVec = [fx * kbHoriz, kbVert, fz * kbHoriz];

    if (sprintKnockback) {
      player.sprinting = false;
      this.sprintResetTimer = 0.22;
    }

    // 3. Sword sweep attack (full charge on ground while standing/walking)
    var sweepTriggered = false;
    var sweepTargets = [];
    var sweepDamage = 0;
    if (target && !isCrit && canSweepAttack(player, item, charge)) {
      var sweepEdge = Math.max(0, Math.floor(safeNum(p.sweepingEdgeLevel, 0)));
      sweepDamage = sweepEdge > 0
        ? Math.round((1.0 + baseDmg * (sweepEdge / (sweepEdge + 1))) * 10) / 10
        : Math.max(1.0, Math.round(baseDmg * 0.25 * 10) / 10);
      sweepTargets = findSweepTargets(target, p.mobs || (entities && entities.mobs) || [], SWEEP_RADIUS, {
        includePassive: !!p.sweepIncludePassive
      });
      sweepTriggered = true;
    }

    var finalDamage = Math.round(scaledDmg * 100) / 100;

    // Emit crit particles & sound
    if (isCrit && target) {
      var cx = safeNum(target.x, 0);
      var cy = safeNum(target.y, 0) + safeNum(target.height, 1.5) * 0.6;
      var cz = safeNum(target.z, 0);
      if (atmosphere && atmosphere.particles && typeof atmosphere.particles.spawnBurst === 'function') {
        atmosphere.particles.spawnBurst('crit_star', cx, cy, cz, 12);
      } else if (entities && typeof entities.spawnCritParticles === 'function') {
        entities.spawnCritParticles(cx, cy, cz, 10);
      }
      callHook(audio, ['playCrit', 'playHit'], []);
      if (typeof p.onCrit === 'function') p.onCrit(target, finalDamage);
    }

    // Apply sweep damage & crescent sweep particle
    if (sweepTriggered && target) {
      var sx = safeNum(target.x, 0);
      var sy = safeNum(target.y, 0) + 1.0;
      var sz = safeNum(target.z, 0);
      if (atmosphere && atmosphere.particles && typeof atmosphere.particles.spawnBurst === 'function') {
        atmosphere.particles.spawnBurst('sweep', sx, sy, sz, 6, { dirX: fx, dirZ: fz });
      }
      callHook(audio, ['playSwing', 'playHit'], []);
      for (var si = 0; si < sweepTargets.length; si++) {
        var sm = sweepTargets[si];
        var sdx = safeNum(sm.x, 0) - safeNum(player.x, 0);
        var sdz = safeNum(sm.z, 0) - safeNum(player.z, 0);
        var sdLen = Math.hypot(sdx, sdz) || 1.0;
        var skb = [(sdx / sdLen) * 0.55, 0.22, (sdz / sdLen) * 0.55];
        if (typeof p.onSweepHit === 'function') {
          p.onSweepHit(sm, sweepDamage, skb);
        } else if (entities && typeof entities.damageMob === 'function') {
          entities.damageMob(sm, sweepDamage, skb, audio);
        } else if (typeof sm.hp === 'number') {
          sm.hp -= sweepDamage;
        }
      }
    }

    // Reset cooldown after swing
    this.resetCooldown(item);

    return {
      damage: finalDamage,
      baseDamage: baseDmg,
      charge: charge,
      chargeMultiplier: chargeMult,
      isCrit: isCrit,
      sprintKnockback: sprintKnockback,
      knockback: knockbackVec,
      sweepTriggered: sweepTriggered,
      sweepDamage: sweepDamage,
      sweepTargets: sweepTargets
    };
  };

  // --- Shield Blocking ---
  CombatController.prototype.setShieldInput = function (heldDown, hasShield) {
    if (!heldDown || !hasShield || this.shieldDisabledTimer > 0) {
      this.isBlocking = false;
      return false;
    }
    this.isBlocking = true;
    return true;
  };

  CombatController.prototype.isShieldDisabled = function () {
    return this.shieldDisabledTimer > 0;
  };

  CombatController.prototype.getMovementSpeedMultiplier = function () {
    if (this.isBlocking) return SHIELD_MOVE_MULT;
    if (this.bowDrawing || this.isConsuming) return 0.35;
    return 1.0;
  };

  CombatController.prototype.getShieldViewmodelOffset = function () {
    var r = this.shieldRaise;
    return {
      raise: r,
      x: -0.18 * r,
      y: 0.14 * r,
      z: -0.12 * r,
      rotX: -0.35 * r,
      rotY: 0.55 * r,
      rotZ: 0.18 * r
    };
  };

  CombatController.prototype.resolveIncomingHit = function (params) {
    var p = params || {};
    var player = p.player || {};
    var rawDamage = Math.max(0, safeNum(p.damage, 0));
    var source = String(p.source || 'mob').toLowerCase();
    var audio = p.audio || null;

    var yaw = safeNum(player.yaw, 0);
    var fwdX = Math.sin(yaw);
    var fwdZ = -Math.cos(yaw);
    var rightX = Math.cos(yaw);
    var rightZ = Math.sin(yaw);

    // Determine incoming attack origin vector (from player -> attacker)
    var toAttackerX = 0;
    var toAttackerZ = 0;
    var hasDir = false;

    if (p.attackerPos) {
      var ax = Array.isArray(p.attackerPos) ? p.attackerPos[0] : p.attackerPos.x;
      var az = Array.isArray(p.attackerPos) ? p.attackerPos[2] : p.attackerPos.z;
      toAttackerX = safeNum(ax, 0) - safeNum(player.x, 0);
      toAttackerZ = safeNum(az, 0) - safeNum(player.z, 0);
      hasDir = Math.hypot(toAttackerX, toAttackerZ) > 1e-4;
    } else if (p.attackDir) {
      // attackDir is direction attack travels (attacker -> player), so negate it
      var adx = Array.isArray(p.attackDir) ? p.attackDir[0] : p.attackDir.x;
      var adz = Array.isArray(p.attackDir) ? p.attackDir[2] : p.attackDir.z;
      toAttackerX = -safeNum(adx, 0);
      toAttackerZ = -safeNum(adz, 0);
      hasDir = Math.hypot(toAttackerX, toAttackerZ) > 1e-4;
    } else if (p.knockback && p.knockback.length >= 3) {
      toAttackerX = -safeNum(p.knockback[0], 0);
      toAttackerZ = -safeNum(p.knockback[2], 0);
      hasDir = Math.hypot(toAttackerX, toAttackerZ) > 1e-4;
    }

    var dotFront = 1.0;
    var sideDot = 0.0;
    if (hasDir) {
      var len = Math.hypot(toAttackerX, toAttackerZ) || 1.0;
      toAttackerX /= len;
      toAttackerZ /= len;
      dotFront = toAttackerX * fwdX + toAttackerZ * fwdZ;
      sideDot = toAttackerX * rightX + toAttackerZ * rightZ;
    }

    var isBlockable = !UNBLOCKABLE_SOURCES[source];
    var isFrontal = dotFront >= 0.0; // 180-degree front arc

    if (this.isBlocking && this.shieldDisabledTimer <= 0 && isBlockable && isFrontal) {
      var isAxe = !!(p.isAxe || (p.attackerWeapon && isAxeItem(p.attackerWeapon)));
      var durabilityCost = rawDamage >= 3.0 ? (Math.floor(rawDamage) + 1) : 1;
      var shieldBroken = false;

      if (p.inventory) {
        var selSlot = typeof p.inventory.getSelected === 'function' ? p.inventory.getSelected() : null;
        var offSlot = typeof p.inventory.getOffhand === 'function' ? p.inventory.getOffhand() : (p.inventory.offhand || null);
        if (isShieldItem(selSlot) && typeof p.inventory.damageSelectedTool === 'function') {
          var dRes = p.inventory.damageSelectedTool(durabilityCost);
          if (dRes && dRes.broken) {
            shieldBroken = true;
            this.isBlocking = false;
          }
        } else if (isShieldItem(offSlot)) {
          var unbLvl = (offSlot.enchants && offSlot.enchants.unbreaking) ? (offSlot.enchants.unbreaking | 0) : 0;
          var actualCost = 0;
          for (var dc = 0; dc < durabilityCost; dc++) {
            if (unbLvl <= 0 || Math.random() < (1.0 / (unbLvl + 1))) actualCost++;
          }
          if (typeof offSlot.durability === 'number') {
            offSlot.durability = Math.max(0, offSlot.durability - actualCost);
            if (offSlot.durability <= 0) {
              shieldBroken = true;
              this.isBlocking = false;
              if (typeof p.inventory.setOffhand === 'function') p.inventory.setOffhand(null);
              else p.inventory.offhand = null;
            }
          }
        } else if (typeof p.inventory.damageSelectedTool === 'function' && !selSlot) {
          // Legacy callers with mock inventory objects that only implement damageSelectedTool
          var dResLegacy = p.inventory.damageSelectedTool(durabilityCost);
          if (dResLegacy && dResLegacy.broken) {
            shieldBroken = true;
            this.isBlocking = false;
          }
        }
      }

      var shieldDisabled = false;
      if (isAxe) {
        this.shieldDisabledTimer = SHIELD_DISABLE_SEC;
        this.isBlocking = false;
        shieldDisabled = true;
      }

      // Attacker knockback (pushes melee attacker back)
      var attackerKnockback = null;
      if (!p.isArrow && source !== 'arrow') {
        var kbDirX = hasDir ? toAttackerX : fwdX;
        var kbDirZ = hasDir ? toAttackerZ : fwdZ;
        attackerKnockback = [kbDirX * 4.5, 0.35, kbDirZ * 4.5];
      }

      callHook(audio, ['playShieldBlock', 'playHit'], []);
      if (typeof p.onBlock === 'function') {
        p.onBlock({
          durabilityCost: durabilityCost,
          shieldDisabled: shieldDisabled,
          shieldBroken: shieldBroken,
          attackerKnockback: attackerKnockback
        });
      }

      return {
        blocked: true,
        frontal: true,
        damageTaken: 0,
        durabilityCost: durabilityCost,
        shieldDisabled: shieldDisabled,
        shieldDisableRemaining: this.shieldDisabledTimer,
        shieldBroken: shieldBroken,
        attackerKnockback: attackerKnockback
      };
    }

    // Unblocked hit: trigger directional camera damage tilt + red hurt pulse
    var tiltSign = hasDir && Math.abs(sideDot) > 0.05 ? (sideDot > 0 ? -1 : 1) : this._tiltFlipSign;
    this._tiltFlipSign = -this._tiltFlipSign;
    this.triggerDamageFeedback(tiltSign, clamp(rawDamage / 6.0, 0.65, 1.35));

    return {
      blocked: false,
      frontal: isFrontal,
      damageTaken: rawDamage,
      durabilityCost: 0,
      shieldDisabled: false,
      shieldDisableRemaining: this.shieldDisabledTimer,
      shieldBroken: false,
      attackerKnockback: null
    };
  };

  // --- Bow Draw Tension & FOV Zoom ---
  CombatController.prototype.setBowInput = function (heldDown, canDraw) {
    if (heldDown && canDraw) {
      this.bowDrawing = true;
      return true;
    }
    return false;
  };

  CombatController.prototype.releaseBow = function (params) {
    var p = params || {};
    var wasDrawing = this.bowDrawing;
    var charge = this.bowDrawProgress;
    this.bowDrawing = false;
    this.bowDrawTime = 0;
    this.bowDrawProgress = 0;

    if (!wasDrawing || charge < 0.1) {
      return { fired: false, charge: charge, power: 0, speed: 0, damage: 0, isCritArrow: false, critTrail: false };
    }

    var stats = computeArrowStats(charge, p.powerEnchantLevel);
    var player = p.player || null;
    var entities = p.entities || null;
    var atmosphere = p.atmosphere || null;
    var audio = p.audio || null;

    var origin = p.origin || (player && typeof player.getEyePosition === 'function' ? player.getEyePosition() : [0, 0, 0]);
    var dir = p.forward || (player && typeof player.getForward === 'function' ? player.getForward() : [0, 0, -1]);

    var arrow = null;
    if (entities && typeof entities.spawnPlayerArrow === 'function') {
      arrow = entities.spawnPlayerArrow(origin, dir, stats.speed, stats.damage, audio);
      if (arrow) {
        arrow.isCrit = stats.isCritArrow;
        arrow.critTrail = stats.critTrail;
      }
    }

    if (stats.critTrail && atmosphere && atmosphere.particles && typeof atmosphere.particles.spawnBurst === 'function') {
      atmosphere.particles.spawnBurst('crit_star', origin[0] + dir[0] * 0.6, origin[1] + dir[1] * 0.6, origin[2] + dir[2] * 0.6, 4);
    }
    callHook(audio, ['playBowRelease', 'playBowShoot', 'playBow'], []);

    return {
      fired: true,
      arrow: arrow,
      charge: stats.charge,
      power: stats.power,
      speed: stats.speed,
      damage: stats.damage,
      isCritArrow: stats.isCritArrow,
      critTrail: stats.critTrail
    };
  };

  CombatController.prototype.getFovMultiplier = function () {
    return this._smoothFovMult;
  };

  CombatController.prototype.getEffectiveFov = function (baseFovDeg) {
    return safeNum(baseFovDeg, 70) * this._smoothFovMult;
  };

  CombatController.prototype.getBowViewmodelState = function (timeSec) {
    var d = this.bowDrawProgress;
    var shake = d >= 0.95 ? Math.sin(safeNum(timeSec, 0) * 52.0) * 0.006 : 0;
    return {
      drawing: this.bowDrawing,
      progress: d,
      pullZ: 0.14 * d,
      offsetY: -0.04 * d + shake,
      fovMultiplier: this._smoothFovMult
    };
  };

  // --- Eating / Drinking Animation ---
  CombatController.prototype.startConsume = function (itemOrId, isDrink) {
    if (this.isConsuming && this.consumeItem === itemOrId) return true;
    this.isConsuming = true;
    this.isDrinking = !!isDrink;
    this.consumeItem = itemOrId;
    this.consumeTimer = 0;
    this.consumeProgress = 0;
    this._consumeTickAccum = 0;
    return true;
  };

  CombatController.prototype.cancelConsume = function () {
    this.isConsuming = false;
    this.isDrinking = false;
    this.consumeItem = null;
    this.consumeTimer = 0;
    this.consumeProgress = 0;
    this._consumeTickAccum = 0;
  };

  CombatController.prototype.getConsumeViewmodelOffset = function () {
    if (!this.isConsuming) {
      return { active: false, x: 0, y: 0, z: 0, rotZ: 0, progress: 0 };
    }
    var bob = Math.sin(this.consumeTimer * 24.0);
    var lift = Math.min(1.0, this.consumeTimer / 0.18);
    return {
      active: true,
      isDrink: this.isDrinking,
      progress: this.consumeProgress,
      x: -0.14 * lift,
      y: 0.12 * lift + (this.isDrinking ? bob * 0.018 : Math.abs(bob) * 0.042),
      z: -0.10 * lift,
      rotZ: bob * (this.isDrinking ? 0.05 : 0.12)
    };
  };

  // --- Directional Damage Camera Tilt & Red Hurt Tint Pulse ---
  CombatController.prototype.triggerDamageFeedback = function (directionSign, intensity) {
    var sign = directionSign < 0 ? -1 : 1;
    var scale = clamp(safeNum(intensity, 1.0), 0.25, 1.65);
    this.damageTiltDeg = clamp(sign * DAMAGE_TILT_DEG * scale, -10.0, 10.0);
    this.hurtTintAlpha = clamp(0.45 * scale, 0.15, 0.72);
  };

  CombatController.prototype.getDamageCameraState = function () {
    return {
      tiltDeg: this.damageTiltDeg,
      tiltRad: this.damageTiltDeg * DEG_TO_RAD,
      hurtTintAlpha: this.hurtTintAlpha
    };
  };

  // --- Per-Frame Update ---
  CombatController.prototype.update = function (dt, context) {
    var step = Math.max(0, safeNum(dt, 0));
    var ctx = context || {};
    var audio = ctx.audio || null;
    var atmosphere = ctx.atmosphere || null;
    var player = ctx.player || null;
    var events = {
      consumeTick: false,
      consumeCompleted: false,
      consumeItem: null,
      consumeWasDrink: false,
      shieldReEnabled: false
    };

    // 1. Attack cooldown recharge
    if (this.cooldownElapsed < this.cooldownDuration) {
      this.cooldownElapsed = Math.min(this.cooldownDuration, this.cooldownElapsed + step);
    }

    // 2. Sprint reset timer
    if (this.sprintResetTimer > 0) {
      this.sprintResetTimer = Math.max(0, this.sprintResetTimer - step);
    }

    // 3. Shield disable countdown & smooth raise animation
    if (this.shieldDisabledTimer > 0) {
      this.shieldDisabledTimer = Math.max(0, this.shieldDisabledTimer - step);
      this.isBlocking = false;
      if (this.shieldDisabledTimer === 0) {
        events.shieldReEnabled = true;
      }
    }
    var targetRaise = this.isBlocking ? 1.0 : 0.0;
    this.shieldRaise += (targetRaise - this.shieldRaise) * (1.0 - Math.exp(-16.0 * step));
    if (Math.abs(this.shieldRaise - targetRaise) < 0.001) this.shieldRaise = targetRaise;

    // 4. Bow draw progression & smooth FOV zoom
    if (this.bowDrawing) {
      this.bowDrawTime = Math.min(BOW_FULL_DRAW_SEC, this.bowDrawTime + step);
      this.bowDrawProgress = clamp(this.bowDrawTime / BOW_FULL_DRAW_SEC, 0, 1);
    }
    var targetFovMult = this.bowDrawing ? computeBowFovMultiplier(this.bowDrawProgress) : 1.0;
    this._smoothFovMult += (targetFovMult - this._smoothFovMult) * (1.0 - Math.exp(-14.0 * step));
    if (Math.abs(this._smoothFovMult - targetFovMult) < 0.0005) this._smoothFovMult = targetFovMult;

    // 5. Eating / drinking progress, periodic crumbs/crunch, completion burp/gulp
    if (this.isConsuming) {
      if (ctx.consumeHeld === false) {
        this.cancelConsume();
      } else {
        this.consumeTimer += step;
        this.consumeProgress = clamp(this.consumeTimer / EAT_DURATION_SEC, 0, 1);
        this._consumeTickAccum += step;

        while (this._consumeTickAccum >= EAT_CRUNCH_INTERVAL_SEC && this.consumeTimer < EAT_DURATION_SEC) {
          this._consumeTickAccum -= EAT_CRUNCH_INTERVAL_SEC;
          events.consumeTick = true;
          if (this.isDrinking) {
            if (!ctx.muteConsumeAudio) callHook(audio, ['playDrink'], []);
          } else {
            if (!ctx.muteConsumeAudio) callHook(audio, ['playEatCrunch', 'playEat'], []);
            if (player && atmosphere && atmosphere.particles && typeof atmosphere.particles.spawnBurst === 'function') {
              var eye = typeof player.getEyePosition === 'function'
                ? player.getEyePosition()
                : [safeNum(player.x, 0), safeNum(player.y, 0) + 1.5, safeNum(player.z, 0)];
              var fwd = typeof player.getForward === 'function'
                ? player.getForward()
                : [Math.sin(safeNum(player.yaw, 0)), 0, -Math.cos(safeNum(player.yaw, 0))];
              atmosphere.particles.spawnBurst('crumb', eye[0] + fwd[0] * 0.45, eye[1] - 0.14, eye[2] + fwd[2] * 0.45, 3, {
                color: ctx.foodColor
              });
            }
          }
          if (typeof ctx.onConsumeTick === 'function') {
            ctx.onConsumeTick({ item: this.consumeItem, isDrink: this.isDrinking, progress: this.consumeProgress });
          }
        }

        if (this.consumeTimer >= EAT_DURATION_SEC) {
          var doneItem = this.consumeItem;
          var doneDrink = this.isDrinking;
          events.consumeCompleted = true;
          events.consumeItem = doneItem;
          events.consumeWasDrink = doneDrink;
          if (!ctx.muteConsumeAudio) {
            if (doneDrink) {
              callHook(audio, ['playDrink'], []);
            } else {
              callHook(audio, ['playBurp', 'playEat'], []);
            }
          }
          if (typeof ctx.onConsumeComplete === 'function') {
            ctx.onConsumeComplete({ item: doneItem, isDrink: doneDrink });
          }
          this.cancelConsume();
        }
      }
    }

    // 6. Directional damage camera tilt & red hurt tint exponential decay
    if (Math.abs(this.damageTiltDeg) > 1e-4) {
      this.damageTiltDeg *= Math.exp(-8.5 * step);
      if (Math.abs(this.damageTiltDeg) < 0.02) this.damageTiltDeg = 0;
    }
    if (this.hurtTintAlpha > 1e-4) {
      this.hurtTintAlpha *= Math.exp(-5.0 * step);
      if (this.hurtTintAlpha < 0.005) this.hurtTintAlpha = 0;
    }

    return events;
  };

  // =========================================================================
  // 5. Magnetic XP Orb Pool (Pure JS + WebGL2 Billboard Helper)
  // =========================================================================

  var XP_ORB_VS = [
    '#version 300 es',
    'precision highp float;',
    'layout(location = 0) in vec2 aCorner;',
    'layout(location = 1) in vec4 aPosSize;',
    'layout(location = 2) in vec4 aColor;',
    'uniform mat4 uViewProj;',
    'uniform vec3 uCamRight;',
    'uniform vec3 uCamUp;',
    'out vec2 vUV;',
    'out vec4 vColor;',
    'void main() {',
    '  vec3 worldPos = aPosSize.xyz + (uCamRight * aCorner.x + uCamUp * aCorner.y) * aPosSize.w;',
    '  vUV = aCorner + 0.5;',
    '  vColor = aColor;',
    '  gl_Position = uViewProj * vec4(worldPos, 1.0);',
    '}'
  ].join('\n');

  var XP_ORB_FS = [
    '#version 300 es',
    'precision highp float;',
    'in vec2 vUV;',
    'in vec4 vColor;',
    'out vec4 fragColor;',
    'void main() {',
    '  vec2 d = vUV - vec2(0.5);',
    '  float r = length(d);',
    '  if (r > 0.48) discard;',
    '  float core = smoothstep(0.48, 0.12, r);',
    '  vec3 col = mix(vColor.rgb * 0.72, vec3(1.0, 1.0, 0.72), core * 0.65);',
    '  fragColor = vec4(col, vColor.a * smoothstep(0.50, 0.34, r));',
    '}'
  ].join('\n');

  function splitXpValue(totalXp) {
    var rem = Math.max(0, Math.floor(safeNum(totalXp, 0)));
    var parts = [];
    while (rem > 0) {
      var picked = 1;
      for (var i = 0; i < XP_SPLIT_VALUES.length; i++) {
        if (rem >= XP_SPLIT_VALUES[i]) {
          picked = XP_SPLIT_VALUES[i];
          break;
        }
      }
      parts.push(picked);
      rem -= picked;
    }
    return parts;
  }

  function compileProgramSimple(gl, vsSrc, fsSrc) {
    var vs = gl.createShader(gl.VERTEX_SHADER);
    gl.shaderSource(vs, vsSrc);
    gl.compileShader(vs);
    if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS)) {
      gl.deleteShader(vs);
      return null;
    }
    var fs = gl.createShader(gl.FRAGMENT_SHADER);
    gl.shaderSource(fs, fsSrc);
    gl.compileShader(fs);
    if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS)) {
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      return null;
    }
    var prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      gl.deleteProgram(prog);
      return null;
    }
    return prog;
  }

  function XPOrbPool(maxOrbs) {
    this.maxOrbs = Math.max(8, Math.floor(safeNum(maxOrbs, 128)));
    this.orbs = new Array(this.maxOrbs);
    for (var i = 0; i < this.maxOrbs; i++) {
      this.orbs[i] = {
        active: false,
        x: 0, y: 0, z: 0,
        vx: 0, vy: 0, vz: 0,
        value: 1,
        size: 0.20,
        age: 0,
        maxAge: 300,
        pickupDelay: 0.15,
        phase: 0
      };
    }
    this._cursor = 0;
    this.activeCount = 0;
    this.magnetRadius = 7.0;
    this.pickupRadius = 0.85;
    this._pickupCombo = 0;
    this._comboDecayTimer = 0;
    this._instanceBuf = new Float32Array(this.maxOrbs * 8);
    this._glCache = null;
  }

  XPOrbPool.prototype._acquireSlot = function () {
    for (var i = 0; i < this.maxOrbs; i++) {
      var idx = (this._cursor + i) % this.maxOrbs;
      if (!this.orbs[idx].active) {
        this._cursor = (idx + 1) % this.maxOrbs;
        return this.orbs[idx];
      }
    }
    // Pool full: recycle oldest active slot
    var oldest = this.orbs[0];
    for (var j = 1; j < this.maxOrbs; j++) {
      if (this.orbs[j].age > oldest.age) oldest = this.orbs[j];
    }
    return oldest;
  };

  XPOrbPool.prototype.spawnXPOrbs = function (x, y, z, totalXp, opts) {
    var parts = splitXpValue(totalXp);
    var spawned = [];
    var o = opts || {};
    var delay = safeNum(o.pickupDelay, 0.15);

    for (var i = 0; i < parts.length; i++) {
      var val = parts[i];
      var orb = this._acquireSlot();
      var wasActive = orb.active;
      var ang = ((i * 2.399963) + Math.random() * 0.6) % TWO_PI;
      var spd = 0.8 + Math.random() * 1.4;
      orb.active = true;
      orb.x = safeNum(x, 0);
      orb.y = safeNum(y, 0);
      orb.z = safeNum(z, 0);
      orb.vx = typeof o.vx === 'number' ? o.vx : Math.cos(ang) * spd;
      orb.vy = typeof o.vy === 'number' ? o.vy : (2.2 + Math.random() * 1.6);
      orb.vz = typeof o.vz === 'number' ? o.vz : Math.sin(ang) * spd;
      orb.value = val;
      orb.size = clamp(0.16 + Math.log(val + 1) * 0.045, 0.16, 0.38);
      orb.age = 0;
      orb.maxAge = safeNum(o.maxAge, 300);
      orb.pickupDelay = delay;
      orb.phase = Math.random() * TWO_PI;
      if (!wasActive) this.activeCount++;
      spawned.push(orb);
    }
    return spawned;
  };

  XPOrbPool.prototype.clear = function () {
    for (var i = 0; i < this.maxOrbs; i++) {
      this.orbs[i].active = false;
    }
    this.activeCount = 0;
    this._pickupCombo = 0;
    this._comboDecayTimer = 0;
  };

  XPOrbPool.prototype.getActiveCount = function () {
    return this.activeCount;
  };

  XPOrbPool.prototype.getNextChimePitch = function () {
    var t = clamp(this._pickupCombo / 10.0, 0, 1);
    return Math.round((0.55 + t * 0.60) * 1000) / 1000;
  };

  XPOrbPool.prototype.update = function (dt, player, world, hooks) {
    var step = clamp(safeNum(dt, 0), 0, 0.25);
    var h = hooks || {};
    var audio = h.audio || null;
    var collectedXp = 0;
    var collectedCount = 0;
    var pitches = [];

    if (this._comboDecayTimer > 0) {
      this._comboDecayTimer -= step;
      if (this._comboDecayTimer <= 0) {
        this._comboDecayTimer = 0;
        this._pickupCombo = 0;
      }
    }

    var hasPlayer = !!(player && !player.dead);
    var px = hasPlayer ? safeNum(player.x, 0) : 0;
    var py = hasPlayer ? safeNum(player.y, 0) + 0.9 : 0;
    var pz = hasPlayer ? safeNum(player.z, 0) : 0;
    var magR = this.magnetRadius;
    var magRSq = magR * magR;
    var pickRSq = this.pickupRadius * this.pickupRadius;
    var floorY = typeof h.groundY === 'number' ? h.groundY : null;

    var alive = 0;
    for (var i = 0; i < this.maxOrbs; i++) {
      var orb = this.orbs[i];
      if (!orb.active) continue;

      orb.age += step;
      if (orb.age >= orb.maxAge) {
        orb.active = false;
        continue;
      }

      // Gravity
      orb.vy -= 18.0 * step;

      // Magnetic attraction within 7 blocks
      if (hasPlayer) {
        var dx = px - orb.x;
        var dy = py - orb.y;
        var dz = pz - orb.z;
        var dSq = dx * dx + dy * dy + dz * dz;

        if (dSq <= pickRSq && orb.age >= orb.pickupDelay) {
          orb.active = false;
          collectedXp += orb.value;
          collectedCount++;
          var pitch = this.getNextChimePitch();
          pitches.push(pitch);
          this._pickupCombo = Math.min(10, this._pickupCombo + 1);
          this._comboDecayTimer = 1.25;

          if (typeof player.addXP === 'function') {
            player.addXP(orb.value, audio);
          } else if (typeof player.xpTotal === 'number') {
            player.xpTotal += orb.value;
          }
          if (typeof h.onPickup === 'function') {
            h.onPickup({ value: orb.value, pitch: pitch, x: orb.x, y: orb.y, z: orb.z });
          }
          callHook(audio, ['playXpOrb'], [undefined, pitch]);
          continue;
        }

        if (dSq < magRSq && dSq > 1e-6) {
          var dist = Math.sqrt(dSq);
          var strength = 1.0 - dist / magR;
          var accel = strength * strength * 42.0;
          orb.vx += (dx / dist) * accel * step;
          orb.vy += (dy / dist) * accel * step + 18.0 * strength * step;
          orb.vz += (dz / dist) * accel * step;
        }
      }

      // Air damping
      var damp = Math.exp(-2.2 * step);
      orb.vx *= damp;
      orb.vz *= damp;

      var nextX = orb.x + orb.vx * step;
      var nextY = orb.y + orb.vy * step;
      var nextZ = orb.z + orb.vz * step;

      // Floor collision & bounce
      var hitFloor = false;
      if (world && typeof world.isSolid === 'function') {
        var bx = Math.floor(nextX);
        var by = Math.floor(nextY - orb.size * 0.5);
        var bz = Math.floor(nextZ);
        if (world.isSolid(bx, by, bz) && orb.vy < 0) {
          nextY = by + 1.0 + orb.size * 0.5;
          hitFloor = true;
        }
      } else if (floorY !== null && nextY - orb.size * 0.5 < floorY && orb.vy < 0) {
        nextY = floorY + orb.size * 0.5;
        hitFloor = true;
      }

      if (hitFloor) {
        if (Math.abs(orb.vy) > 1.2) {
          orb.vy = -orb.vy * 0.42;
        } else {
          orb.vy = 0;
        }
        var floorDrag = (MC.PerfHighFPS && typeof MC.PerfHighFPS.scaleFriction === 'function')
          ? MC.PerfHighFPS.scaleFriction(0.72, step)
          : Math.pow(0.72, step * 60.0);
        orb.vx *= floorDrag;
        orb.vz *= floorDrag;
      }

      orb.x = nextX;
      orb.y = nextY;
      orb.z = nextZ;
      alive++;
    }

    this.activeCount = alive;
    return {
      collectedXp: collectedXp,
      collectedCount: collectedCount,
      pitches: pitches,
      activeCount: alive
    };
  };

  // Compatible with OpenVoxel Renderer.renderBoxes()
  XPOrbPool.prototype.collectRenderBoxes = function (timeSec) {
    var t = safeNum(timeSec, 0);
    var boxes = [];
    for (var i = 0; i < this.maxOrbs; i++) {
      var orb = this.orbs[i];
      if (!orb.active) continue;
      var pulse = 0.5 + 0.5 * Math.sin(t * 7.0 + orb.phase);
      boxes.push({
        pos: [orb.x, orb.y + Math.sin(t * 4.5 + orb.phase) * 0.04, orb.z],
        size: [orb.size, orb.size, orb.size],
        rotY: t * 2.5 + orb.phase,
        color: [0.35 + 0.60 * pulse, 0.96, 0.15 + 0.25 * (1.0 - pulse), 0.92],
        fullBright: true,
        kind: 'xp_orb'
      });
    }
    return boxes;
  };

  // Standalone WebGL2 instanced billboard renderer (zero allocations per frame)
  XPOrbPool.prototype.render = function (gl, viewProj, camRight, camUp, timeSec) {
    if (!gl || this.activeCount === 0) return 0;

    if (!this._glCache || this._glCache.gl !== gl) {
      var prog = compileProgramSimple(gl, XP_ORB_VS, XP_ORB_FS);
      if (!prog) return 0;
      var vao = gl.createVertexArray();
      gl.bindVertexArray(vao);

      var quadVbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, quadVbo);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
        -0.5, -0.5,  0.5, -0.5,  0.5,  0.5,
        -0.5, -0.5,  0.5,  0.5, -0.5,  0.5
      ]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

      var instVbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, instVbo);
      gl.bufferData(gl.ARRAY_BUFFER, this._instanceBuf.byteLength, gl.DYNAMIC_DRAW);

      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 0);
      gl.vertexAttribDivisor(1, 1);

      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 32, 16);
      gl.vertexAttribDivisor(2, 1);

      gl.bindVertexArray(null);

      this._glCache = {
        gl: gl,
        prog: prog,
        vao: vao,
        instVbo: instVbo,
        uViewProj: gl.getUniformLocation(prog, 'uViewProj'),
        uCamRight: gl.getUniformLocation(prog, 'uCamRight'),
        uCamUp: gl.getUniformLocation(prog, 'uCamUp')
      };
    }

    var t = safeNum(timeSec, 0);
    var count = 0;
    var buf = this._instanceBuf;
    for (var i = 0; i < this.maxOrbs; i++) {
      var orb = this.orbs[i];
      if (!orb.active) continue;
      var off = count * 8;
      var pulse = 0.5 + 0.5 * Math.sin(t * 7.0 + orb.phase);
      buf[off]     = orb.x;
      buf[off + 1] = orb.y + Math.sin(t * 4.5 + orb.phase) * 0.04;
      buf[off + 2] = orb.z;
      buf[off + 3] = orb.size;
      buf[off + 4] = 0.32 + 0.62 * pulse;
      buf[off + 5] = 0.96;
      buf[off + 6] = 0.14 + 0.28 * (1.0 - pulse);
      buf[off + 7] = 0.92;
      count++;
    }
    if (count === 0) return 0;

    var c = this._glCache;
    gl.useProgram(c.prog);
    gl.uniformMatrix4fv(c.uViewProj, false, viewProj);
    gl.uniform3fv(c.uCamRight, camRight);
    gl.uniform3fv(c.uCamUp, camUp);

    gl.bindVertexArray(c.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, c.instVbo);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, buf.subarray(0, count * 8));

    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, count);
    gl.depthMask(true);
    gl.bindVertexArray(null);
    return count;
  };

  // =========================================================================
  // Public Namespace Export: MC.CombatPolish
  // =========================================================================

  var defaultController = new CombatController();
  var defaultXpPool = new XPOrbPool(128);

  MC.CombatPolish = {
    ATTACK_SPEEDS: ATTACK_SPEEDS,
    BOW_FULL_DRAW_SEC: BOW_FULL_DRAW_SEC,
    BOW_MAX_FOV_ZOOM: BOW_MAX_FOV_ZOOM,
    EAT_DURATION_SEC: EAT_DURATION_SEC,
    SHIELD_DISABLE_SEC: SHIELD_DISABLE_SEC,
    SWEEP_RADIUS: SWEEP_RADIUS,
    DAMAGE_TILT_DEG: DAMAGE_TILT_DEG,

    CombatController: CombatController,
    XPOrbPool: XPOrbPool,

    createController: function (opts) { return new CombatController(opts); },
    createXPOrbPool: function (maxOrbs) { return new XPOrbPool(maxOrbs); },

    // Pure helpers
    getAttackSpeed: getAttackSpeed,
    getCooldownDuration: getCooldownDuration,
    computeDamageMultiplier: computeDamageMultiplier,
    getCrosshairIndicatorState: getCrosshairIndicatorState,
    renderCrosshairIndicator: renderCrosshairIndicator,
    checkCriticalHit: checkCriticalHit,
    canSweepAttack: canSweepAttack,
    findSweepTargets: findSweepTargets,
    computeBowPower: computeBowPower,
    computeBowFovMultiplier: computeBowFovMultiplier,
    computeArrowStats: computeArrowStats,
    splitXpValue: splitXpValue,
    isSwordItem: isSwordItem,
    isAxeItem: isAxeItem,
    isShieldItem: isShieldItem,
    isBowItem: isBowItem,

    // Default singleton convenience API
    defaultController: defaultController,
    xpOrbs: defaultXpPool,
    getChargeProgress: function () { return defaultController.getChargeProgress(); },
    getDamageMultiplier: function (p) { return defaultController.getDamageMultiplier(p); },
    spawnXPOrbs: function (x, y, z, totalXp, opts) { return defaultXpPool.spawnXPOrbs(x, y, z, totalXp, opts); }
  };
})(typeof window !== 'undefined' ? (window.MC = window.MC || {}) : (globalThis.MC = globalThis.MC || {}));
