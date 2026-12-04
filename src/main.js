(function (MC) {
  'use strict';

  var DAY_CYCLE_SEC = 600; // 10-minute full day/night cycle
  var AUTO_SAVE_INTERVAL = 30;
  var BASE_MOUSE_SENS = 0.0022;
  var CAMERA_MODE_LABELS = [
    'Camera: First-Person',
    'Camera: Third-Person Back',
    'Camera: Third-Person Front'
  ];
  var DEFAULT_SETTINGS = {
    renderDist: 5,
    fovDeg: 75,
    sensitivity: 0.0022,
    masterVolume: 0.75,
    sfxVolume: 0.85,
    musicVolume: 0.55,
    musicEnabled: true,
    clouds: true,
    smoothLighting: true,
    particles: true,
    viewBobbing: true,
    playerSkin: 'steve'
  };

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function safeSpawnXYZ(world) {
    if (!world || typeof world.getSpawnPosition !== 'function') {
      return { x: 0.5, y: 68, z: 0.5 };
    }
    var sp = world.getSpawnPosition();
    if (Array.isArray(sp)) {
      return { x: sp[0], y: sp[1], z: sp[2] };
    }
    if (sp && typeof sp === 'object') {
      return {
        x: typeof sp.x === 'number' ? sp.x : 0.5,
        y: typeof sp.y === 'number' ? sp.y : 68,
        z: typeof sp.z === 'number' ? sp.z : 0.5
      };
    }
    return { x: 0.5, y: 68, z: 0.5 };
  }

  function Game() {
    this.canvas = document.getElementById('glcanvas');
    this.renderer = null;
    this.audio = null;
    this.storage = MC.Storage || null;
    this.ui = null;

    this.world = null;
    this.player = null;
    this.entities = null;
    this.currentWorldMeta = null;
    this.isPreview = true;

    this.timeSec = 0;
    this.dayTime = 0.14; // Bright morning on initial panorama
    this.dayCount = 1;
    this.weather = 'clear';
    this.weatherTimer = 240;
    this.autoSaveTimer = 0;

    this.fps = 60;
    this._fpsFrames = 0;
    this._fpsAccum = 0;
    this._lastFrameMs = 0;
    this._rafId = 0;

    this.pointerLocked = false;
    this._intentionalUnlock = false;
    this._intentionalUnlockTimer = 0;
    this._lastPointerUnlockMs = 0;
    this._dragLooking = false;
    this._wasDead = false;
    this._wasInWater = false;
    this._sleepState = null;
    this._sleepAlpha = 0;
    this._redstoneAccum = 0;
    this._dragonWasAlive = false;
    this._ambientParticleAccum = 0;
    this._campfireCrackleTimer = 0;
    this._mpListenersBound = false;
    this.settings = this._loadSettings();

    // OpenVoxel v4 runtime state
    this._sfxPreloaded = false;
    this._workerInFlight = new Map();
    this._chunkMeshGen = new Map();
    this._remoteCosmetics = Object.create(null);
    this._remoteEmotes = Object.create(null);
    this._bpPos1 = null;
    this._bpPos2 = null;
    this._activeBlueprint = null;
    this._bpRotation = 0;
    this._bpUndoStack = [];
    this._platformSyncTimer = 0;
    this._statsCounters = {
      blocksMined: 0,
      mobsKilled: 0,
      bossesKilled: 0,
      tradesCompleted: 0,
      craftsCompleted: 0
    };
    this._lastAdvCount = 0;
    this._lastStepKey = '';
    this._stepCheckTimer = 0;
    this._prevMiningTarget = null;
    this._prevMiningBlockId = 0;
    this._minigameRewardedId = null;
    this._minigameBannerClearTimer = 0;
    this._activeMinigameHud = null;
    this._v4RoomHudAccum = 0;

    this.previewAngle = 0;
    this.previewCenter = { x: 0.5, y: 64, z: 0.5 };

    this.keys = Object.create(null);
    this.mouseButtons = { left: false, right: false };
    this._pendingAttackPress = false;
    this._pendingUsePress = false;
    this._pendingLookDx = 0;
    this._pendingLookDy = 0;

    this._onMeshReady = this._handleMeshReady.bind(this);
    this._onChunkUnload = this._handleChunkUnload.bind(this);
    this._loopBound = this._loop.bind(this);
  }

  Game.prototype.init = function () {
    var self = this;

    // Initialize Audio
    if (MC.Audio) {
      this.audio = (typeof MC.Audio === 'function') ? new MC.Audio() : MC.Audio;
    }

    // Load unified settings exclusively from MC.Storage
    this.settings = this._loadSettings();

    // Initialize UI
    this.ui = new MC.UI({
      getContext: function () { return self._getCommandContext(); },
      initialSettings: this.settings,
      onClickSound: function () { self._audioCall('playClick'); },
      onEnchantSound: function () { self._audioCall('playEnchant'); },
      onTradeSound: function (accepted) { self._audioCall('playVillagerTrade', accepted !== false); },
      onQuickPlay: function (mode) { self.startQuickWorld(mode); },
      onCreateWorld: function (opts) { self.createAndStartWorld(opts); },
      onLoadWorld: function (id) { self.loadAndStartWorld(id); },
      onDeleteWorld: function (id) { self.deleteWorldById(id); },
      onExportWorld: function (id) { self.exportWorldById(id); },
      onImportWorld: function (jsonStr) { self.importWorldFromJSON(jsonStr); },
      onResume: function () { self.resumeGame(); },
      onSaveWorld: function () { self.saveCurrentWorld(true); },
      onQuitToTitle: function () { self.quitToTitle(); },
      onRespawn: function () { self.respawnPlayer(); },
      onSelectSlot: function (idx) { self.selectHotbarSlot(idx); },
      onChatSubmit: function (text) {
        var trimmed = String(text == null ? '' : text).trim();
        var res = self.execCommand(text);
        if (trimmed && trimmed[0] !== '/' && MC.Multiplayer && typeof MC.Multiplayer.isConnected === 'function' && MC.Multiplayer.isConnected() && typeof MC.Multiplayer.sendChat === 'function') {
          MC.Multiplayer.sendChat(trimmed);
        }
        return res;
      },
      onOpenEnchanting: function (wx, wy, wz, power) { self.openEnchanting(wx, wy, wz, power); },
      onOpenTrading: function (villager) { self.openTrading(villager); },
      onOpenAnvil: function () { self.openAnvil(); },
      onOpenBrewingStand: function (wx, wy, wz) { self.openBrewingStand(wx, wy, wz); },
      onOpenEnderChest: function () { self.openEnderChest(); },
      onOpenSignEditor: function (wx, wy, wz) { self.openSignEditor(wx, wy, wz); },
      onOpenAdvancements: function () { self.openAdvancements(); },
      onCloseEnchanting: function () { self._requestPointerLockSafe(); },
      onCloseTrading: function () { self._requestPointerLockSafe(); },
      onEnchantApplied: function () {
        self._audioCall('playEnchant');
        if (MC.Advancements && typeof MC.Advancements.emit === 'function') MC.Advancements.emit('enchant_item');
        if (self.ui && typeof self.ui.markInventoryDirty === 'function') self.ui.markInventoryDirty();
      },
      onTradeCompleted: function () {
        self._audioCall('playVillagerTrade', true);
        self._statsCounters.tradesCompleted++;
        self._recordShopEvent('trade', 1);
        if (MC.Advancements && typeof MC.Advancements.emit === 'function') MC.Advancements.emit('trade_villager');
        if (self.ui && typeof self.ui.markInventoryDirty === 'function') self.ui.markInventoryDirty();
      },
      onCraftCompleted: function () {
        self._statsCounters.craftsCompleted++;
        self._recordShopEvent('craft_item', 1);
      },
      onAnvilApplied: function () {
        self._audioCall('playAnvilUse');
        if (MC.Advancements && typeof MC.Advancements.emit === 'function') MC.Advancements.emit('anvil');
        if (self.ui && typeof self.ui.markInventoryDirty === 'function') self.ui.markInventoryDirty();
      },
      onReleasePointerLock: function () { self._releasePointerLock(); },
      onGraphicsPresetChange: function (presetName) { self.applyGraphicsPreset(presetName); },
      onOpenOnlineHub: function (tab) { self.openOnlineHub(tab); },
      onOpenSkinStudio: function () { self.openSkinStudio(); },
      onOpenShop: function (tab) { self.openShop(tab); },
      onOpenBlueprints: function () { self.openBlueprintsPanel(); },
      onHostOnlineRoom: function (opts) { self.hostOnlineRoom(opts); },
      onJoinOnlineRoom: function (code, info) { self.joinOnlineRoom(code, info); },
      onLeaveRoom: function () { self.leaveOnlineRoom(); },
      onToggleVoice: function () { self.toggleVoiceChat(); },
      onStartMiniGame: function (modeId) { self.startMiniGame(modeId); },
      onSkinStudioEquip: function () { self._syncLocalCosmetics(true); },
      onPublishSkin: function (payload) { self.publishSkinToGallery(payload); },
      onImportGallerySkin: function (item) { self.importGallerySkin(item); },
      onImportGalleryBlueprint: function (item) { self.importGalleryBlueprint(item); },
      onPlatformAuthChange: function () { self._syncLocalCosmetics(false); },
      onUseShopBlueprint: function (bpItem) { self.useShopBlueprint(bpItem); },
      onSelectBlueprint: function (bp) { self.selectBlueprint(bp); },
      onRotateBlueprint: function () { self.rotateActiveBlueprint(); },
      onPasteBlueprint: function () { self.pasteActiveBlueprint(); },
      onUndoBlueprint: function () { self.undoBlueprint(); },
      onBlueprintSetPos: function (idx) { self.setBlueprintCapturePos(idx); },
      onBlueprintCapture: function (name) { self.captureBlueprint(name); },
      onPublishBlueprint: function (bp) { self.publishBlueprintToGallery(bp); },
      getBlueprintState: function () {
        return {
          pos1: self._bpPos1,
          pos2: self._bpPos2,
          activeBlueprint: self._activeBlueprint,
          rotation: self._bpRotation,
          undoCount: self._bpUndoStack.length
        };
      },
      onTriggerEmote: function (emoteId, spec) { self.triggerEmote(emoteId, spec); },
      getMultiplayerWorldState: function () { return self.getMultiplayerWorldState(); },
      onCloseOverlay: function () { self._requestPointerLockSafe(); },
      onSettingsChange: function (settings) { self._applySettings(settings, true); }
    });

    this._applySettings(this.settings, false);

    // Initialize WebGL2 Renderer
    if (!this.canvas || !MC.Renderer) {
      this.ui.showFatalError('Failed to initialize OpenVoxel: WebGL2 renderer module missing.');
      return;
    }
    try {
      this.renderer = new MC.Renderer(this.canvas);
      this.renderer.resize();
      if (typeof this.renderer.getIcons === 'function') {
        this.ui.setIcons(this.renderer.getIcons());
      }
    } catch (err) {
      this.ui.showFatalError('WebGL2 initialization failed: ' + (err && err.message ? err.message : String(err)));
      return;
    }

    this._bindGlobalEvents();
    this._initMultiplayer();
    this._initV4Systems();
    this._exposeDebugAPI();

    // Load saved worlds list for Title Screen
    this.refreshWorldList();

    // Boot live animated 3D preview world behind the Title Screen
    this._startPreviewWorld();
    this.ui.setScreen('title');

    // Handle URL query params (?seed=, ?mode=, ?bp=, ?room=)
    this._applyStartupUrlParams();

    this._lastFrameMs = performance.now();
    this._rafId = requestAnimationFrame(this._loopBound);
  };

  Game.prototype._audioCall = function (method) {
    if (!this.audio || typeof this.audio[method] !== 'function') return;
    try {
      var args = Array.prototype.slice.call(arguments, 1);
      this.audio[method].apply(this.audio, args);
    } catch (_) {}
  };

  Game.prototype._normalizeSettings = function (raw) {
    var base = (this.storage && this.storage.DEFAULT_SETTINGS) ? this.storage.DEFAULT_SETTINGS : DEFAULT_SETTINGS;
    var src = raw && typeof raw === 'object' ? raw : {};
    var fovVal = typeof src.fovDeg === 'number' && isFinite(src.fovDeg)
      ? src.fovDeg
      : (typeof src.fov === 'number' && isFinite(src.fov) ? src.fov : (base.fovDeg || 75));
    var musicOn = typeof src.musicEnabled === 'boolean'
      ? src.musicEnabled
      : (typeof src.music === 'boolean' ? src.music : (base.musicEnabled !== false));
    var rdVal = typeof src.renderDist === 'number' && isFinite(src.renderDist) ? src.renderDist : (base.renderDist || 5);
    var sensVal = typeof src.sensitivity === 'number' && isFinite(src.sensitivity) ? src.sensitivity : (base.sensitivity || BASE_MOUSE_SENS);
    var masterVol = typeof src.masterVolume === 'number' && isFinite(src.masterVolume) ? src.masterVolume : (base.masterVolume != null ? base.masterVolume : 0.75);
    var sfxVol = typeof src.sfxVolume === 'number' && isFinite(src.sfxVolume) ? src.sfxVolume : (base.sfxVolume != null ? base.sfxVolume : 0.85);
    var musicVol = typeof src.musicVolume === 'number' && isFinite(src.musicVolume) ? src.musicVolume : (base.musicVolume != null ? base.musicVolume : 0.55);
    var skinVal = (src.playerSkin === 'steve' || src.playerSkin === 'alex' || src.playerSkin === 'knight' || src.playerSkin === 'explorer')
      ? src.playerSkin
      : (base.playerSkin || 'steve');
    var out = {
      renderDist: clamp(Math.round(rdVal), 2, 12),
      fovDeg: clamp(Math.round(fovVal), 50, 110),
      fov: clamp(Math.round(fovVal), 50, 110),
      sensitivity: clamp(sensVal, 0.0002, 5.0),
      masterVolume: clamp(masterVol, 0, 1),
      sfxVolume: clamp(sfxVol, 0, 1),
      musicVolume: clamp(musicVol, 0, 1),
      musicEnabled: !!musicOn,
      music: !!musicOn,
      clouds: src.clouds !== undefined ? !!src.clouds : (base.clouds !== false),
      smoothLighting: src.smoothLighting !== undefined ? !!src.smoothLighting : (base.smoothLighting !== false),
      particles: src.particles !== undefined ? !!src.particles : (base.particles !== false),
      viewBobbing: src.viewBobbing !== undefined ? !!src.viewBobbing : (base.viewBobbing !== false),
      playerSkin: skinVal
    };
    return out;
  };

  Game.prototype._loadSettings = function () {
    var stored = null;
    if (this.storage && typeof this.storage.loadSettings === 'function') {
      try {
        stored = this.storage.loadSettings();
      } catch (_) {}
    }
    return this._normalizeSettings(stored);
  };

  Game.prototype._getSettings = function () {
    if (this.ui && this.ui.settings) {
      return this._normalizeSettings(Object.assign({}, this.settings || DEFAULT_SETTINGS, this.ui.settings));
    }
    return this.settings || this._normalizeSettings(null);
  };

  Game.prototype._applySettings = function (settings, persist) {
    var prevSmooth = this.settings ? this.settings.smoothLighting : true;
    var merged = this._normalizeSettings(Object.assign({}, this.settings || DEFAULT_SETTINGS, settings || {}));
    this.settings = merged;

    if (this.ui) {
      if (!this.ui.settings || typeof this.ui.settings !== 'object') {
        this.ui.settings = {};
      }
      Object.assign(this.ui.settings, merged);
    }

    if (persist !== false && this.storage && typeof this.storage.saveSettings === 'function') {
      try {
        this.storage.saveSettings({
          renderDist: merged.renderDist,
          fovDeg: merged.fovDeg,
          sensitivity: merged.sensitivity,
          masterVolume: merged.masterVolume,
          sfxVolume: merged.sfxVolume,
          musicVolume: merged.musicVolume,
          musicEnabled: merged.musicEnabled,
          clouds: merged.clouds,
          smoothLighting: merged.smoothLighting,
          particles: merged.particles,
          viewBobbing: merged.viewBobbing,
          playerSkin: merged.playerSkin
        });
      } catch (_) {}
    }

    this._audioCall('setVolumes', {
      master: merged.masterVolume,
      sfx: merged.sfxVolume,
      music: merged.musicVolume
    });
    this._audioCall('setMasterVolume', merged.masterVolume);
    this._audioCall('setVolume', merged.masterVolume);
    this._audioCall('setMusicEnabled', !!merged.musicEnabled);
    if (!merged.musicEnabled) {
      this._audioCall('stopMusic');
    } else if (!this.isPreview && this.ui && this.ui.screen === 'playing') {
      this._audioCall('startMusic');
    }

    if (this.player) {
      this.player.viewBobbing = !!merged.viewBobbing;
      this.player.skin = merged.playerSkin;
      this.player.playerSkin = merged.playerSkin;
    }

    if (this.world) {
      this.world.smoothLighting = !!merged.smoothLighting;
      if (prevSmooth !== merged.smoothLighting && this.world.chunks && typeof this.world.chunks.forEach === 'function') {
        this.world.chunks.forEach(function (chunk) {
          if (chunk) chunk.dirty = true;
        });
      }
    }
  };

  Game.prototype._handleMeshReady = function (key, mesh) {
    if (this.renderer && typeof this.renderer.uploadChunkMesh === 'function') {
      this.renderer.uploadChunkMesh(key, mesh);
    }
  };

  Game.prototype._handleChunkUnload = function (key) {
    if (this.renderer && typeof this.renderer.deleteChunkMesh === 'function') {
      this.renderer.deleteChunkMesh(key);
    }
  };

  Game.prototype._startPreviewWorld = function () {
    this.isPreview = true;
    this.currentWorldMeta = null;
    this.player = null;
    this.entities = null;
    this.weather = 'clear';
    this.dayTime = 0.16;

    if (this.renderer && typeof this.renderer.clearAllChunks === 'function') {
      this.renderer.clearAllChunks();
    }
    if (!MC.World) return;

    this.world = new MC.World(424242);
    this.world.smoothLighting = !!this._getSettings().smoothLighting;
    var sp = safeSpawnXYZ(this.world);
    this.previewCenter = { x: sp.x, y: sp.y + 8, z: sp.z };
    this.previewAngle = 0.4;

    if (this.ui && typeof this.ui.updateBossBar === 'function') {
      this.ui.updateBossBar(null);
    }

    var previewDist = Math.min(5, this._getSettings().renderDist);
    this.world.updateAround(sp.x, sp.z, previewDist, 140, this._onMeshReady, this._onChunkUnload);
  };

  Game.prototype._populateCreativeHotbar = function (inv) {
    if (!inv || !MC.BLOCKS) return;
    var B = MC.BLOCKS;
    var starter = [
      B.GRASS, B.COBBLESTONE, B.OAK_PLANKS, B.OAK_LOG,
      B.GLASS, B.BRICKS, B.TORCH, B.CRAFTING_TABLE, B.TNT
    ];
    for (var i = 0; i < starter.length && i < 9; i++) {
      if (starter[i]) inv.setSlot(i, { id: starter[i], count: 64 });
    }
  };

  Game.prototype._startWorldInternal = function (record, isNew) {
    var self = this;
    this.isPreview = false;
    this._clearInputs();
    this._wasDead = false;
    this._wasInWater = false;
    this._sleepState = null;
    this._sleepAlpha = 0;
    this._redstoneAccum = 0;
    this._dragonWasAlive = false;
    this.autoSaveTimer = 0;

    var curSettings = this._getSettings();
    var mode = (record.gameMode || record.mode) === 'creative' ? 'creative' : 'survival';
    var seed = record.seed != null ? record.seed : (Math.floor(Math.random() * 2147483646) + 1);
    var rawWorldMode = record.worldMode || (record.worldState && record.worldState.worldMode) || 'default';
    var worldMode = (MC.WorldModes && typeof MC.WorldModes.normalizeMode === 'function')
      ? MC.WorldModes.normalizeMode(rawWorldMode)
      : String(rawWorldMode || 'default');

    this.currentWorldMeta = {
      id: record.id || ('world_' + Date.now().toString(36)),
      name: record.name || 'New World',
      seed: seed,
      gameMode: mode,
      worldMode: worldMode,
      createdAt: record.createdAt || Date.now()
    };

    if (this.renderer && typeof this.renderer.clearAllChunks === 'function') {
      this.renderer.clearAllChunks();
    }
    this._workerInFlight.clear();
    this._chunkMeshGen.clear();

    this.world = new MC.World(seed);
    if (typeof this.world.setWorldMode === 'function') {
      this.world.setWorldMode(worldMode);
    } else {
      this.world.worldMode = worldMode;
    }
    this.world.smoothLighting = !!curSettings.smoothLighting;
    if (record.worldState && typeof this.world.importState === 'function') {
      this.world.importState(record.worldState);
    } else if (typeof this.world.importState === 'function' && (record.version >= 3 || record.dimensions)) {
      this.world.importState(record);
    } else if (record.modifications && typeof this.world.importModifications === 'function') {
      this.world.importModifications(record.modifications);
    }
    if (record.dragonDefeated) {
      this.world.dragonDefeated = true;
    }

    // Restore shared 27-slot Ender Chest (persisted across all dimensions in Save v4)
    if (Array.isArray(record.enderChest)) {
      this.world.enderChest = record.enderChest.slice(0, 27);
      while (this.world.enderChest.length < 27) this.world.enderChest.push(null);
    } else if (record.worldState && Array.isArray(record.worldState.enderChest)) {
      this.world.enderChest = record.worldState.enderChest.slice(0, 27);
      while (this.world.enderChest.length < 27) this.world.enderChest.push(null);
    } else if (!Array.isArray(this.world.enderChest)) {
      this.world.enderChest = new Array(27).fill(null);
    }

    // Reset advancements on fresh world creation, or restore saved state on load
    if (MC.Advancements) {
      if (isNew) {
        if (typeof MC.Advancements.reset === 'function') MC.Advancements.reset();
      } else if (record.advancements && typeof MC.Advancements.importState === 'function') {
        MC.Advancements.importState(record.advancements);
      } else if (record.worldState && record.worldState.advancements && typeof MC.Advancements.importState === 'function') {
        MC.Advancements.importState(record.worldState.advancements);
      } else if (typeof MC.Advancements.reset === 'function') {
        MC.Advancements.reset();
      }
    }
    var savedDim = (record.dimension === 'nether' || record.dimension === 'end') ? record.dimension : 'overworld';
    if (savedDim !== (this.world.dimension || 'overworld')) {
      if (typeof this.world.switchDimension === 'function') {
        this.world.switchDimension(savedDim, record.player ? record.player.x : 0, record.player ? record.player.z : 0);
      } else {
        this.world.dimension = savedDim;
      }
    }

    this.dayTime = typeof record.dayTime === 'number' && isFinite(record.dayTime) ? ((record.dayTime % 1) + 1) % 1 : 0.10;
    this.dayCount = typeof record.dayCount === 'number' && record.dayCount >= 1 ? Math.floor(record.dayCount) : 1;
    this.weather = (record.weather === 'rain' || record.weather === 'snow') ? record.weather : 'clear';
    this.weatherTimer = 180 + Math.random() * 180;

    var inv = MC.Inventory ? new MC.Inventory() : null;
    var sp = (MC.WorldModes && typeof MC.WorldModes.getSpawnPos === 'function')
      ? MC.WorldModes.getSpawnPos(worldMode, function () { return safeSpawnXYZ(self.world); })
      : safeSpawnXYZ(this.world);
    if (!sp || typeof sp.x !== 'number') sp = safeSpawnXYZ(this.world);
    this.player = new MC.Player({
      x: sp.x,
      y: sp.y,
      z: sp.z,
      yaw: 0.35,
      pitch: -0.08,
      gameMode: mode,
      inventory: inv
    });

    if (record.player && typeof this.player.deserialize === 'function') {
      this.player.deserialize(record.player);
    }
    if (!record.player && record.inventory && this.player.inventory && typeof this.player.inventory.deserialize === 'function') {
      this.player.inventory.deserialize(record.inventory);
    }
    if (isNew && mode === 'creative' && this.player.inventory) {
      this._populateCreativeHotbar(this.player.inventory);
    }
    if (typeof this.player.cameraMode !== 'number') {
      this.player.cameraMode = 0;
    }
    this.player.viewBobbing = !!curSettings.viewBobbing;
    this.player.skin = curSettings.playerSkin || 'steve';
    this.player.playerSkin = curSettings.playerSkin || 'steve';
    if (MC.Shop && typeof MC.Shop.getEquipped === 'function') {
      var eqStart = MC.Shop.getEquipped();
      if (eqStart && eqStart.netPayload) this.player.cosmetics = eqStart.netPayload;
    }
    this._lastAdvCount = (MC.Advancements && typeof MC.Advancements.getUnlockedCount === 'function')
      ? MC.Advancements.getUnlockedCount()
      : 0;

    this.player.onDimensionTravel = function (nextDim) {
      var target = (nextDim === 'nether' || nextDim === 'overworld' || nextDim === 'end')
        ? nextDim
        : ((self.world && (self.world.dimension === 'nether' || self.world.dimension === 'end')) ? 'overworld' : 'nether');
      self.setDimension(target);
    };
    this.player.onSleep = function () {
      self.triggerSleep();
    };
    this.player.onOpenEnchanting = function (wx, wy, wz, power) {
      self.openEnchanting(wx, wy, wz, power);
    };
    this.player.onOpenTrading = function (villager) {
      self.openTrading(villager);
    };
    this._syncPlayerModeAliases();

    this.entities = MC.EntityManager ? new MC.EntityManager(this.world, this.audio) : null;

    // Pre-warm chunks around player so first rendered frame is complete
    var rd = curSettings.renderDist || 5;
    if (savedDim === 'end') {
      this.world.updateAround(0, 0, Math.max(rd, 4), 180, this._onMeshReady, this._onChunkUnload);
    }
    this.world.updateAround(this.player.x, this.player.z, rd, 180, this._onMeshReady, this._onChunkUnload);
    if (savedDim === 'end') {
      this._spawnEndEncounter();
    }

    // Ensure player is not stuck inside a solid block after spawn/load
    if (this.player.collidesAt && this.player.collidesAt(this.world, this.player.x, this.player.y, this.player.z)) {
      for (var dy = 1; dy <= 16; dy++) {
        if (!this.player.collidesAt(this.world, this.player.x, this.player.y + dy, this.player.z)) {
          this.player.y += dy;
          break;
        }
      }
    }

    this.ui.markInventoryDirty();
    this.ui.setScreen(this.player.dead ? 'death' : 'playing');
    if (this.player.dead) {
      this.ui.showDeathScreen('You perished in the wilderness.', [this.player.x, this.player.y, this.player.z]);
    } else {
      this.ui.addChatMessage('Entered "' + this.currentWorldMeta.name + '" (Seed: ' + this.world.seed + ', Mode: ' + this.player.gameMode + ')', 'sys');
      this._audioCall('unlock');
      if (curSettings.musicEnabled) this._audioCall('startMusic');
      this._requestPointerLockSafe();
    }

    if (isNew) {
      setTimeout(function () { self.saveCurrentWorld(false); }, 50);
    }
  };

  Game.prototype._syncPlayerModeAliases = function () {
    if (!this.player) return;
    this.player.mode = this.player.gameMode;
    this.player.gamemode = this.player.gameMode;
  };

  // ==================== WORLD STORAGE ACTIONS ====================
  Game.prototype.refreshWorldList = function () {
    var self = this;
    if (!this.storage || typeof this.storage.listWorlds !== 'function') {
      this.ui.renderWorldList([]);
      return Promise.resolve([]);
    }
    return Promise.resolve(this.storage.listWorlds()).then(function (list) {
      self.ui.renderWorldList(list || []);
      return list || [];
    }).catch(function () {
      self.ui.renderWorldList([]);
      return [];
    });
  };

  Game.prototype.startQuickWorld = function (mode, seed, worldMode) {
    var self = this;
    var gm = mode === 'creative' ? 'creative' : 'survival';
    var name = gm === 'creative' ? 'Creative World' : 'Survival World';
    var seedVal = seed != null ? seed : (Math.floor(Math.random() * 2147483646) + 1);
    var wm = (MC.WorldModes && typeof MC.WorldModes.normalizeMode === 'function')
      ? MC.WorldModes.normalizeMode(worldMode || (this.ui && this.ui.worldMode) || 'default')
      : (worldMode || 'default');

    if (this.storage && typeof this.storage.createWorld === 'function') {
      return Promise.resolve(this.storage.createWorld({ name: name, seed: seedVal, gameMode: gm, worldMode: wm }))
        .then(function (rec) {
          if (rec && !rec.worldMode) rec.worldMode = wm;
          self._startWorldInternal(rec, true);
          return rec;
        })
        .catch(function () {
          var fallback = { id: 'world_' + Date.now().toString(36), name: name, seed: seedVal, gameMode: gm, worldMode: wm };
          self._startWorldInternal(fallback, true);
          return fallback;
        });
    }
    var rec = { id: 'world_' + Date.now().toString(36), name: name, seed: seedVal, gameMode: gm, worldMode: wm };
    this._startWorldInternal(rec, true);
    return Promise.resolve(rec);
  };

  Game.prototype.createAndStartWorld = function (opts) {
    var self = this;
    var gm = opts && (opts.mode === 'creative' || opts.gameMode === 'creative') ? 'creative' : 'survival';
    var name = (opts && opts.name) || 'New World';
    var seed = (opts && opts.seed != null) ? opts.seed : (Math.floor(Math.random() * 2147483646) + 1);
    var wm = (MC.WorldModes && typeof MC.WorldModes.normalizeMode === 'function')
      ? MC.WorldModes.normalizeMode((opts && opts.worldMode) || (this.ui && this.ui.worldMode) || 'default')
      : ((opts && opts.worldMode) || 'default');

    if (this.storage && typeof this.storage.createWorld === 'function') {
      return Promise.resolve(this.storage.createWorld({ name: name, seed: seed, gameMode: gm, worldMode: wm }))
        .then(function (rec) {
          if (rec && !rec.worldMode) rec.worldMode = wm;
          self._startWorldInternal(rec, true);
          return rec;
        });
    }
    var rec = { id: 'world_' + Date.now().toString(36), name: name, seed: seed, gameMode: gm, worldMode: wm };
    this._startWorldInternal(rec, true);
    return Promise.resolve(rec);
  };

  Game.prototype.loadAndStartWorld = function (id) {
    var self = this;
    if (!this.storage || typeof this.storage.loadWorld !== 'function') return Promise.resolve(null);
    return Promise.resolve(this.storage.loadWorld(id)).then(function (rec) {
      if (!rec) {
        self.ui.showToast('World not found.');
        return null;
      }
      self._startWorldInternal(rec, false);
      return rec;
    });
  };

  Game.prototype.deleteWorldById = function (id) {
    var self = this;
    if (!this.storage || typeof this.storage.deleteWorld !== 'function') return Promise.resolve();
    return Promise.resolve(this.storage.deleteWorld(id)).then(function () {
      self.ui.showToast('World deleted.');
      return self.refreshWorldList();
    });
  };

  Game.prototype.exportWorldById = function (id) {
    var self = this;
    if (!this.storage || typeof this.storage.loadWorld !== 'function') return Promise.resolve();
    return Promise.resolve(this.storage.loadWorld(id)).then(function (rec) {
      if (!rec) return;
      var json = typeof self.storage.exportWorldJSON === 'function'
        ? self.storage.exportWorldJSON(rec)
        : JSON.stringify(rec, null, 2);
      var safeName = String(rec.name || 'world').replace(/[^a-z0-9_-]+/gi, '_').toLowerCase();
      var blob = new Blob([json], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = safeName + '.mcworld.json';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      self.ui.showToast('Exported "' + rec.name + '"');
    });
  };

  Game.prototype.importWorldFromJSON = function (jsonStr) {
    var self = this;
    if (!this.storage || typeof this.storage.importWorldJSON !== 'function') return Promise.resolve();
    return Promise.resolve(this.storage.importWorldJSON(jsonStr)).then(function (rec) {
      self.ui.showToast('Imported "' + (rec && rec.name ? rec.name : 'World') + '"');
      return self.refreshWorldList();
    }).catch(function (err) {
      self.ui.showToast('Import failed: ' + (err && err.message ? err.message : 'Invalid JSON'));
    });
  };

  Game.prototype._buildSavePayload = function () {
    if (this.isPreview || !this.world || !this.player || !this.currentWorldMeta) return null;
    var curSettings = this._getSettings();
    return {
      version: 4,
      id: this.currentWorldMeta.id,
      name: this.currentWorldMeta.name,
      seed: this.world.seed,
      worldMode: this.world.worldMode || this.currentWorldMeta.worldMode || 'default',
      dimension: this.world.dimension || 'overworld',
      dragonDefeated: !!this.world.dragonDefeated,
      playerSkin: curSettings.playerSkin || 'steve',
      gameMode: this.player.gameMode,
      dayTime: this.dayTime,
      dayCount: this.dayCount,
      weather: this.weather,
      player: typeof this.player.serialize === 'function' ? this.player.serialize() : null,
      inventory: (this.player.inventory && typeof this.player.inventory.serialize === 'function')
        ? this.player.inventory.serialize()
        : null,
      enderChest: Array.isArray(this.world.enderChest) ? this.world.enderChest : null,
      advancements: (MC.Advancements && typeof MC.Advancements.exportState === 'function')
        ? MC.Advancements.exportState()
        : null,
      modifications: typeof this.world.exportModifications === 'function' ? this.world.exportModifications() : null,
      worldState: typeof this.world.exportState === 'function' ? this.world.exportState() : null,
      createdAt: this.currentWorldMeta.createdAt
    };
  };

  Game.prototype.saveCurrentWorld = function (notify) {
    var self = this;
    var payload = this._buildSavePayload();
    if (!payload || !this.storage || typeof this.storage.saveWorld !== 'function') {
      return Promise.resolve(null);
    }
    return Promise.resolve(this.storage.saveWorld(payload)).then(function (saved) {
      if (notify && self.ui) self.ui.showToast('World saved!');
      return saved;
    }).catch(function () {
      return null;
    });
  };

  Game.prototype.quitToTitle = function () {
    var self = this;
    this._releasePointerLock();
    this._clearInputs();
    this._audioCall('stopMusic');
    this._audioCall('stopDisc');
    if (MC.Multiplayer && typeof MC.Multiplayer.isConnected === 'function' && MC.Multiplayer.isConnected() && typeof MC.Multiplayer.disconnect === 'function') {
      try { MC.Multiplayer.disconnect(); } catch (_) {}
    }
    this.saveCurrentWorld(false).then(function () {
      self._startPreviewWorld();
      self.ui.setScreen('title');
      self.refreshWorldList();
    });
  };

  // ==================== GAMEPLAY CONTROL HELPERS ====================
  Game.prototype.pauseGame = function () {
    if (this.isPreview || this.ui.screen !== 'playing') return;
    this._clearInputs();
    this._releasePointerLock();
    this.ui.setScreen('pause');
  };

  Game.prototype.resumeGame = function () {
    if (this.isPreview) return;
    this.ui.setScreen('playing');
    this._audioCall('unlock');
    this._requestPointerLockSafe();
  };

  Game.prototype.respawnPlayer = function () {
    if (!this.player || !this.world) return;
    this.player.respawn(this.world);
    this._wasDead = false;
    this._clearInputs();
    this.ui.setScreen('playing');
    this._requestPointerLockSafe();
  };

  Game.prototype._countNearbyBookshelves = function (wx, wy, wz) {
    if (!this.world || typeof this.world.getBlock !== 'function') return 0;
    var bookshelfId = (MC.BLOCKS && MC.BLOCKS.BOOKSHELF) ? MC.BLOCKS.BOOKSHELF : 57;
    var count = 0;
    for (var dy = 0; dy <= 1; dy++) {
      for (var dx = -2; dx <= 2; dx++) {
        for (var dz = -2; dz <= 2; dz++) {
          if (Math.abs(dx) < 2 && Math.abs(dz) < 2) continue;
          if (this.world.getBlock(wx + dx, wy + dy, wz + dz) === bookshelfId) {
            count++;
            if (count >= 15) return 15;
          }
        }
      }
    }
    return count;
  };

  Game.prototype.openEnchanting = function (wx, wy, wz, bookshelfPower) {
    if (this.isPreview || !this.player || !this.ui) return;
    var bx = typeof wx === 'number' ? Math.floor(wx) : Math.floor(this.player.x);
    var by = typeof wy === 'number' ? Math.floor(wy) : Math.floor(this.player.y);
    var bz = typeof wz === 'number' ? Math.floor(wz) : Math.floor(this.player.z);
    var power = (typeof bookshelfPower === 'number' && isFinite(bookshelfPower))
      ? clamp(Math.floor(bookshelfPower), 0, 15)
      : this._countNearbyBookshelves(bx, by, bz);
    this._clearInputs();
    this._releasePointerLock();
    if (typeof this.ui.openEnchanting === 'function') {
      this.ui.openEnchanting(bx, by, bz, power);
    } else if (typeof this.ui.openModal === 'function') {
      this.ui.openModal('enchanting', [bx, by, bz], { bookshelfPower: power });
    }
  };

  Game.prototype.openTrading = function (villagerMob) {
    if (this.isPreview || !this.player || !this.ui || !villagerMob) return;
    var self = this;
    this._clearInputs();
    this._releasePointerLock();
    var trades = (this.entities && typeof this.entities.getVillagerTrades === 'function')
      ? this.entities.getVillagerTrades(villagerMob)
      : (villagerMob.trades || null);
    if (typeof this.ui.openVillagerTrade === 'function') {
      this.ui.openVillagerTrade(villagerMob, trades, this.player.inventory, function (trade, res) {
        if (res && res.ok) {
          self._statsCounters.tradesCompleted++;
        }
      });
    } else if (typeof this.ui.openTrading === 'function') {
      this.ui.openTrading(villagerMob);
    } else if (typeof this.ui.openModal === 'function') {
      this.ui.openModal('trading', villagerMob);
    }
  };

  Game.prototype.openAnvil = function () {
    if (this.isPreview || !this.player || !this.ui) return;
    this._clearInputs();
    this._releasePointerLock();
    if (typeof this.ui.openAnvil === 'function') {
      this.ui.openAnvil();
    } else if (typeof this.ui.openModal === 'function') {
      this.ui.openModal('anvil', null);
    }
  };

  Game.prototype.openBrewingStand = function (wx, wy, wz) {
    if (this.isPreview || !this.player || !this.ui) return;
    var bx = typeof wx === 'number' ? Math.floor(wx) : Math.floor(this.player.x);
    var by = typeof wy === 'number' ? Math.floor(wy) : Math.floor(this.player.y);
    var bz = typeof wz === 'number' ? Math.floor(wz) : Math.floor(this.player.z);
    this._clearInputs();
    this._releasePointerLock();
    if (typeof this.ui.openBrewingStand === 'function') {
      this.ui.openBrewingStand(bx, by, bz);
    } else if (typeof this.ui.openModal === 'function') {
      this.ui.openModal('brewing', [bx, by, bz]);
    }
  };

  Game.prototype.openEnderChest = function () {
    if (this.isPreview || !this.player || !this.ui) return;
    if (this.world && !Array.isArray(this.world.enderChest)) {
      this.world.enderChest = new Array(27).fill(null);
    }
    this._clearInputs();
    this._releasePointerLock();
    if (typeof this.ui.openEnderChest === 'function') {
      this.ui.openEnderChest();
    } else if (typeof this.ui.openModal === 'function') {
      this.ui.openModal('ender_chest', null);
    }
  };

  Game.prototype.openSignEditor = function (wx, wy, wz) {
    if (this.isPreview || !this.player || !this.ui) return;
    var bx = typeof wx === 'number' ? Math.floor(wx) : Math.floor(this.player.x);
    var by = typeof wy === 'number' ? Math.floor(wy) : Math.floor(this.player.y);
    var bz = typeof wz === 'number' ? Math.floor(wz) : Math.floor(this.player.z);
    this._clearInputs();
    this._releasePointerLock();
    if (typeof this.ui.openSignEditor === 'function') {
      this.ui.openSignEditor(bx, by, bz);
    } else if (typeof this.ui.openModal === 'function') {
      this.ui.openModal('sign', [bx, by, bz]);
    }
  };

  Game.prototype.openAdvancements = function () {
    if (this.isPreview || !this.player || !this.ui) return;
    this._clearInputs();
    this._releasePointerLock();
    if (typeof this.ui.openAdvancements === 'function') {
      this.ui.openAdvancements();
    } else if (typeof this.ui.openModal === 'function') {
      this.ui.openModal('advancements', null);
    }
  };

  Game.prototype.openMultiplayer = function () {
    if (!this.ui) return;
    this._clearInputs();
    this._releasePointerLock();
    if (typeof this.ui.openMultiplayer === 'function') {
      this.ui.openMultiplayer();
    } else if (typeof this.ui.openModal === 'function') {
      this.ui.openModal('multiplayer', null);
    }
  };

  Game.prototype.getMultiplayerWorldState = function () {
    if (!this.world) return null;
    return {
      seed: this.world.seed,
      dimension: this.world.dimension || 'overworld',
      worldMods: typeof this.world.exportModifications === 'function' ? this.world.exportModifications() : null,
      dayTime: this.dayTime,
      dayCount: this.dayCount,
      weather: this.weather
    };
  };

  Game.prototype._initMultiplayer = function () {
    if (this._mpListenersBound || !MC.Multiplayer) return;
    this._mpListenersBound = true;
    var self = this;

    if (typeof MC.Multiplayer.onBlockEdit === 'function') {
      MC.Multiplayer.onBlockEdit(function (evt) {
        if (!evt || !self.world || self.isPreview) return;
        var targetDim = evt.dim || evt.dimension || 'overworld';
        var curDim = self.world.dimension || 'overworld';
        if (targetDim === curDim) {
          var meta = (typeof evt.meta === 'number') ? (evt.meta & 255) : 0;
          if (meta !== 0) {
            self.world.setBlock(evt.x, evt.y, evt.z, evt.id, meta, { recordMod: true });
            if (typeof self.world.setMeta === 'function' && (!self.world.getMeta || self.world.getMeta(evt.x, evt.y, evt.z) !== meta)) {
              self.world.setMeta(evt.x, evt.y, evt.z, meta);
            }
          } else {
            self.world.setBlock(evt.x, evt.y, evt.z, evt.id, { recordMod: true, meta: 0 });
            if (typeof self.world.setMeta === 'function' && self.world.getMeta && self.world.getMeta(evt.x, evt.y, evt.z) !== 0) {
              self.world.setMeta(evt.x, evt.y, evt.z, 0);
            }
          }
          if (typeof self.world.updateRedstone === 'function') {
            self.world.updateRedstone(evt.x, evt.y, evt.z);
          }
        }
      });
    }

    if (typeof MC.Multiplayer.onChat === 'function') {
      MC.Multiplayer.onChat(function (msg) {
        if (!msg || !self.ui) return;
        var sender = msg.name || 'Player';
        var body = msg.text != null ? String(msg.text) : '';
        if (body) {
          self.ui.addChatMessage('<' + sender + '> ' + body, 'normal');
        }
      });
    }

    if (typeof MC.Multiplayer.onPeerChange === 'function') {
      MC.Multiplayer.onPeerChange(function (evt) {
        if (!evt) return;
        if (self.ui) {
          if (evt.type === 'join' && evt.peer && evt.peer.name) {
            self.ui.addChatMessage(evt.peer.name + ' joined the game', 'sys');
          } else if (evt.type === 'leave' && evt.peer && evt.peer.name) {
            self.ui.addChatMessage(evt.peer.name + ' left the game', 'sys');
          } else if (evt.type === 'disconnected') {
            self.ui.addChatMessage('Disconnected from multiplayer session.', 'sys');
          }
          if (typeof self.ui.updateMultiplayerStatus === 'function') {
            self.ui.updateMultiplayerStatus(evt.status || (MC.Multiplayer.getStatus ? MC.Multiplayer.getStatus() : null));
          }
        }
      });
    }

    if (typeof MC.Multiplayer.onWelcome === 'function') {
      MC.Multiplayer.onWelcome(function (welcome) {
        if (!welcome) return;
        var hostName = welcome.hostName || 'Host';
        var targetDim = (welcome.dimension === 'nether' || welcome.dimension === 'end') ? welcome.dimension : 'overworld';
        var mods = welcome.worldMods || welcome.modifications || null;

        if (self.isPreview || !self.world || (welcome.seed != null && self.world.seed !== welcome.seed)) {
          var guestRec = {
            id: 'mp_' + String(welcome.room || 'session').replace(/[^a-z0-9_-]+/gi, '_'),
            name: 'Multiplayer (' + (welcome.room || hostName) + ')',
            seed: welcome.seed != null ? welcome.seed : 424242,
            dimension: targetDim,
            gameMode: self.player ? self.player.gameMode : 'survival',
            dayTime: typeof welcome.dayTime === 'number' ? welcome.dayTime : 0.14,
            dayCount: typeof welcome.dayCount === 'number' ? welcome.dayCount : 1,
            weather: welcome.weather || 'clear',
            modifications: mods
          };
          self._startWorldInternal(guestRec, false);
        } else {
          if (mods && typeof self.world.importModifications === 'function') {
            self.world.importModifications(mods);
          }
          if (typeof welcome.dayTime === 'number' && isFinite(welcome.dayTime)) {
            self.dayTime = ((welcome.dayTime % 1) + 1) % 1;
          }
          if (typeof welcome.dayCount === 'number' && welcome.dayCount >= 1) {
            self.dayCount = Math.floor(welcome.dayCount);
          }
          if (welcome.weather === 'clear' || welcome.weather === 'rain' || welcome.weather === 'snow') {
            self.weather = welcome.weather;
          }
          if (targetDim !== (self.world.dimension || 'overworld')) {
            self.setDimension(targetDim);
          }
        }

        if (self.ui) {
          self.ui.addChatMessage('Connected to ' + hostName + "'s world!", 'sys');
          if (typeof self.ui.updateRoomHud === 'function' && typeof MC.Multiplayer.getStatus === 'function') {
            self.ui.updateRoomHud(MC.Multiplayer.getStatus());
          }
        }
        self._syncLocalCosmetics(true);
      });
    }

    if (typeof MC.Multiplayer.onCosmetics === 'function') {
      MC.Multiplayer.onCosmetics(function (evt) {
        if (!evt) return;
        var pid = evt.peerId || evt.id;
        if (!pid) return;
        if (evt.cosmetics && typeof evt.cosmetics === 'object') {
          self._remoteCosmetics[pid] = evt.cosmetics;
        }
        if (evt.skin && self.renderer && typeof self.renderer.setRemotePlayerSkin === 'function') {
          var rawSkin = evt.skin;
          if (rawSkin instanceof Uint8Array && rawSkin.length === 64 * 64 * 4) {
            self.renderer.setRemotePlayerSkin(pid, rawSkin);
          } else if (typeof rawSkin === 'string' && rawSkin.charAt(0) === '{' && MC.SkinStudio && typeof MC.SkinStudio.importCompactJSON === 'function') {
            try {
              var decoded = MC.SkinStudio.importCompactJSON(rawSkin);
              var px = (decoded && decoded.pixels) ? decoded.pixels : decoded;
              if (px instanceof Uint8Array && px.length === 64 * 64 * 4) {
                self.renderer.setRemotePlayerSkin(pid, px);
              }
            } catch (_) {}
          }
        }
      });
    }

    if (typeof MC.Multiplayer.onEmote === 'function') {
      MC.Multiplayer.onEmote(function (evt) {
        if (!evt) return;
        var pid = evt.peerId || evt.id;
        var emoteId = evt.emoteId || evt.emote;
        if (!pid || !emoteId) return;
        self._remoteEmotes[pid] = { id: String(emoteId), until: self.timeSec + 3.2 };
        if (self.ui && evt.name) {
          self.ui.addChatMessage('* ' + evt.name + ' performed ' + String(emoteId).replace(/^emote_/, ''), 'sys');
        }
      });
    }

    if (typeof MC.Multiplayer.onMinigame === 'function') {
      MC.Multiplayer.onMinigame(function (evt) {
        if (!evt) return;
        var et = evt.eventType || evt.type;
        var payload = evt.payload || {};
        if (et === 'start' && payload.mode && self.ui) {
          self.ui.showToast((evt.name || 'Host') + ' started ' + String(payload.mode).replace(/_/g, ' ') + '!');
        } else if (et === 'finish' && payload.winner && self.ui) {
          self.ui.showToast('Mini-game winner: ' + payload.winner + '!');
        }
      });
    }
  };

  Game.prototype.setCameraMode = function (mode) {
    if (!this.player) return 0;
    var m = ((Math.floor(mode || 0) % 3) + 3) % 3;
    this.player.cameraMode = m;
    var label = CAMERA_MODE_LABELS[m] || CAMERA_MODE_LABELS[0];
    if (this.ui) {
      if (typeof this.ui.setCameraMode === 'function') {
        this.ui.setCameraMode(m, label);
      } else if (typeof this.ui.showToast === 'function') {
        this.ui.showToast(label);
      }
    }
    return m;
  };

  Game.prototype.cycleCameraMode = function () {
    if (!this.player) return 0;
    var cur = typeof this.player.cameraMode === 'number' ? this.player.cameraMode : 0;
    return this.setCameraMode((cur + 1) % 3);
  };

  Game.prototype.openModal = function (name, blockPos, extra) {
    if (name === null || name === '' || name === 'close') {
      if (this.ui.screen === 'modal') this.ui.closeModal();
      else if (this.ui.screen === 'pause') this.resumeGame();
      else if (this.ui.screen === 'chat') this.ui.closeChat();
      return;
    }
    if (name === 'title') {
      this.quitToTitle();
      return;
    }
    if (name === 'pause') {
      this.pauseGame();
      return;
    }
    if (name === 'settings') {
      this.pauseGame();
      this.ui.showPauseSubView('settings');
      return;
    }
    if (name === 'death') {
      if (this.player) {
        this.ui.showDeathScreen('You died.', [this.player.x, this.player.y, this.player.z]);
      }
      return;
    }
    if (this.isPreview || !this.player) return;
    if (name === 'enchanting' || name === 'enchant') {
      var ex = Array.isArray(blockPos) ? blockPos[0] : (blockPos && typeof blockPos.x === 'number' ? blockPos.x : Math.floor(this.player.x));
      var ey = Array.isArray(blockPos) ? blockPos[1] : (blockPos && typeof blockPos.y === 'number' ? blockPos.y : Math.floor(this.player.y));
      var ez = Array.isArray(blockPos) ? blockPos[2] : (blockPos && typeof blockPos.z === 'number' ? blockPos.z : Math.floor(this.player.z));
      var power = (extra && typeof extra.bookshelfPower === 'number')
        ? extra.bookshelfPower
        : (blockPos && typeof blockPos.bookshelfPower === 'number' ? blockPos.bookshelfPower : undefined);
      this.openEnchanting(ex, ey, ez, power);
      return;
    }
    if (name === 'trading' || name === 'trade' || name === 'villager') {
      var villager = (extra && extra.villager) ? extra.villager : blockPos;
      if (villager) {
        this.openTrading(villager);
        return;
      }
    }
    if (name === 'anvil') {
      this.openAnvil();
      return;
    }
    if (name === 'brewing' || name === 'brewing_stand') {
      var brx = Array.isArray(blockPos) ? blockPos[0] : (blockPos && typeof blockPos.x === 'number' ? blockPos.x : Math.floor(this.player.x));
      var bry = Array.isArray(blockPos) ? blockPos[1] : (blockPos && typeof blockPos.y === 'number' ? blockPos.y : Math.floor(this.player.y));
      var brz = Array.isArray(blockPos) ? blockPos[2] : (blockPos && typeof blockPos.z === 'number' ? blockPos.z : Math.floor(this.player.z));
      this.openBrewingStand(brx, bry, brz);
      return;
    }
    if (name === 'ender_chest' || name === 'enderchest') {
      this.openEnderChest();
      return;
    }
    if (name === 'sign' || name === 'sign_editor') {
      var sgx = Array.isArray(blockPos) ? blockPos[0] : (blockPos && typeof blockPos.x === 'number' ? blockPos.x : Math.floor(this.player.x));
      var sgy = Array.isArray(blockPos) ? blockPos[1] : (blockPos && typeof blockPos.y === 'number' ? blockPos.y : Math.floor(this.player.y));
      var sgz = Array.isArray(blockPos) ? blockPos[2] : (blockPos && typeof blockPos.z === 'number' ? blockPos.z : Math.floor(this.player.z));
      this.openSignEditor(sgx, sgy, sgz);
      return;
    }
    if (name === 'advancements') {
      this.openAdvancements();
      return;
    }
    if (name === 'multiplayer') {
      this.openMultiplayer();
      return;
    }
    this._clearInputs();
    this._releasePointerLock();
    this.ui.openModal(name, blockPos || null);
  };

  Game.prototype.selectHotbarSlot = function (idx) {
    if (!this.player || !this.player.inventory) return;
    this.player.inventory.setSelectedSlot(idx);
    this.ui.markInventoryDirty();
  };

  Game.prototype.setGameMode = function (mode) {
    if (!this.player) return;
    if (typeof this.player.setGameMode === 'function') {
      this.player.setGameMode(mode);
    } else {
      this.player.gameMode = mode === 'creative' ? 'creative' : 'survival';
    }
    this._syncPlayerModeAliases();
    if (this.currentWorldMeta) this.currentWorldMeta.gameMode = this.player.gameMode;
    this.ui.markInventoryDirty();
  };

  Game.prototype.setDayTime = function (t) {
    if (typeof t !== 'number' || !isFinite(t)) return;
    this.dayTime = ((t % 1) + 1) % 1;
  };

  Game.prototype.setWeather = function (w) {
    if (w !== 'clear' && w !== 'rain' && w !== 'snow') return;
    this.weather = w;
    this.weatherTimer = 240;
  };

  Game.prototype._getArmorPoints = function () {
    if (!this.player || !this.player.inventory) return 0;
    var inv = this.player.inventory;
    if (typeof inv.getArmorPoints === 'function') {
      return clamp(inv.getArmorPoints() || 0, 0, 20);
    }
    var armor = Array.isArray(inv.armor) ? inv.armor : null;
    if (!armor) return 0;
    var pts = 0;
    for (var i = 0; i < 4; i++) {
      var a = armor[i];
      if (a && a.id && MC.Registry && typeof MC.Registry.getArmorDefense === 'function') {
        pts += MC.Registry.getArmorDefense(a.id);
      }
    }
    return clamp(pts, 0, 20);
  };

  Game.prototype._spawnEndEncounter = function () {
    if (!this.world || this.world.dimension !== 'end' || !this.entities) return;
    if (this.world.dragonDefeated) {
      if (typeof this.world.buildEndExitPortal === 'function') {
        this.world.buildEndExitPortal();
      }
      return;
    }

    if (typeof this.entities.spawnEndEncounter === 'function') {
      this.entities.spawnEndEncounter(this.world);
      this._dragonWasAlive = !!(typeof this.entities.getActiveBoss === 'function' && this.entities.getActiveBoss());
      return;
    }

    var hasDragon = false;
    if (typeof this.entities.getActiveBoss === 'function' && this.entities.getActiveBoss()) {
      hasDragon = true;
    } else if (Array.isArray(this.entities.mobs)) {
      for (var i = 0; i < this.entities.mobs.length; i++) {
        if (this.entities.mobs[i] && this.entities.mobs[i].type === 'ender_dragon' && !this.entities.mobs[i].dead) {
          hasDragon = true;
          break;
        }
      }
    }

    var existingCrystals = Array.isArray(this.entities.endCrystals) ? this.entities.endCrystals.length : 0;
    if (existingCrystals === 0 && typeof this.entities.spawnEndCrystal === 'function') {
      var pillars = (typeof this.world.getEndPillarTops === 'function') ? this.world.getEndPillarTops() : null;
      if (Array.isArray(pillars) && pillars.length > 0) {
        for (var p = 0; p < pillars.length; p++) {
          var pt = pillars[p];
          if (Array.isArray(pt) && pt.length >= 3) {
            this.entities.spawnEndCrystal(pt[0] + 0.5, pt[1] + 1, pt[2] + 0.5);
          } else if (pt && typeof pt.x === 'number') {
            this.entities.spawnEndCrystal(pt.x + 0.5, pt.y + 1, pt.z + 0.5);
          }
        }
      } else {
        var B = MC.BLOCKS || {};
        var obsId = B.OBSIDIAN || 43;
        var count = 8;
        var radius = 30;
        for (var k = 0; k < count; k++) {
          var ang = (k / count) * Math.PI * 2;
          var px = Math.round(Math.cos(ang) * radius);
          var pz = Math.round(Math.sin(ang) * radius);
          var topY = 76;
          if (typeof this.world.getBlock === 'function') {
            for (var sy = 112; sy >= 50; sy--) {
              if (this.world.getBlock(px, sy, pz) === obsId) {
                topY = sy;
                break;
              }
            }
          }
          this.entities.spawnEndCrystal(px + 0.5, topY + 1, pz + 0.5);
        }
      }
    }

    if (!hasDragon && typeof this.entities.spawnMob === 'function') {
      this.entities.spawnMob('ender_dragon', 0.5, 84, 0.5);
      hasDragon = true;
    }
    this._dragonWasAlive = hasDragon;
  };

  Game.prototype.setDimension = function (targetDim) {
    if (!this.world || !this.player) return { ok: false, dimension: 'overworld' };
    var rawDim = String(targetDim || '').toLowerCase().trim();
    var dim = rawDim === 'nether'
      ? 'nether'
      : ((rawDim === 'end' || rawDim === 'the_end' || rawDim === 'the end') ? 'end' : 'overworld');
    var currentDim = this.world.dimension || 'overworld';
    if (currentDim === dim) {
      return { ok: true, dimension: dim, pos: [this.player.x, this.player.y, this.player.z], unchanged: true };
    }

    var arrival = null;
    if (typeof this.world.switchDimension === 'function') {
      arrival = this.world.switchDimension(dim, this.player.x, this.player.z);
    } else {
      this.world.dimension = dim;
      if (this.world.chunks && typeof this.world.chunks.clear === 'function') {
        this.world.chunks.clear();
      }
    }

    if (this.renderer && typeof this.renderer.clearAllChunks === 'function') {
      this.renderer.clearAllChunks();
    }
    if (this.entities && typeof this.entities.clear === 'function') {
      this.entities.clear();
    }
    this._dragonWasAlive = false;

    var dest = null;
    if (Array.isArray(arrival) && arrival.length >= 3) {
      dest = { x: arrival[0], y: arrival[1], z: arrival[2] };
    } else if (arrival && typeof arrival === 'object' && typeof arrival.x === 'number') {
      dest = { x: arrival.x, y: arrival.y, z: arrival.z };
    } else {
      dest = safeSpawnXYZ(this.world);
    }

    this.player.x = dest.x;
    this.player.y = dest.y;
    this.player.z = dest.z;
    this.player.vx = 0;
    this.player.vy = 0;
    this.player.vz = 0;
    this.player.fallDistance = 0;
    this.player.portalTimer = 0;
    this.player.portalAlpha = 0;
    this.player.portalCooldown = 4.0;

    var rd = this._getSettings().renderDist || 5;
    if (typeof this.world.updateAround === 'function') {
      if (dim === 'end') {
        this.world.updateAround(0, 0, Math.max(rd, 4), 180, this._onMeshReady, this._onChunkUnload);
      }
      this.world.updateAround(this.player.x, this.player.z, rd, 180, this._onMeshReady, this._onChunkUnload);
    }

    if (this.player.collidesAt && this.player.collidesAt(this.world, this.player.x, this.player.y, this.player.z)) {
      for (var dy = 1; dy <= 16; dy++) {
        if (!this.player.collidesAt(this.world, this.player.x, this.player.y + dy, this.player.z)) {
          this.player.y += dy;
          break;
        }
      }
    }

    if (dim === 'end') {
      this._spawnEndEncounter();
      this._audioCall('playEndPortalOpen');
      this._audioCall('playPortal');
      if (MC.Advancements && typeof MC.Advancements.emit === 'function') MC.Advancements.emit('enter_end');
    } else {
      if (dim === 'nether' && MC.Advancements && typeof MC.Advancements.emit === 'function') {
        MC.Advancements.emit('enter_nether');
      }
      if (this.ui && typeof this.ui.updateBossBar === 'function') {
        this.ui.updateBossBar(null);
      }
      this._audioCall('playPortal');
    }

    if (this.ui) {
      var msg = dim === 'nether'
        ? 'Entered The Nether!'
        : (dim === 'end' ? 'Entered The End!' : 'Returned to the Overworld!');
      this.ui.addChatMessage(msg, 'sys');
    }
    this.saveCurrentWorld(false);
    return { ok: true, dimension: dim, pos: [this.player.x, this.player.y, this.player.z] };
  };

  Game.prototype.triggerSleep = function () {
    if (!this.player || this.isPreview) return false;
    if (this._sleepState && this._sleepState.active) return false;
    this._sleepState = {
      active: true,
      elapsed: 0,
      duration: 1.4,
      applied: false
    };
    this._audioCall('playSleep');
    return true;
  };

  Game.prototype._tickSleep = function (dt) {
    if (!this._sleepState || !this._sleepState.active) {
      this._sleepAlpha = 0;
      return;
    }
    var st = this._sleepState;
    st.elapsed += dt;
    if (st.elapsed < 0.5) {
      this._sleepAlpha = clamp(st.elapsed / 0.5, 0, 1);
    } else if (st.elapsed < 0.85) {
      this._sleepAlpha = 1;
      if (!st.applied) {
        st.applied = true;
        this.dayTime = 0.22; // Dawn
        this.dayCount += 1;
        this.weather = 'clear';
        this.weatherTimer = 240;
        if (this.player && !this.player.dead) {
          if (typeof this.player.heal === 'function') {
            this.player.heal(4);
          } else {
            this.player.health = Math.min(this.player.maxHealth || 20, (this.player.health || 0) + 4);
          }
        }
        if (this.ui) {
          this.ui.addChatMessage('Slept until dawn! (+4 HP)', 'sys');
        }
      }
    } else if (st.elapsed < st.duration) {
      this._sleepAlpha = clamp(1 - (st.elapsed - 0.85) / (st.duration - 0.85), 0, 1);
    } else {
      this._sleepAlpha = 0;
      this._sleepState = null;
    }
  };

  Game.prototype.buildPortal = function () {
    if (!this.world || !this.player) return { ok: false };
    var B = MC.BLOCKS || { AIR: 0, OBSIDIAN: 43, PORTAL: 46 };
    var obsidianId = B.OBSIDIAN || 43;
    var portalId = B.PORTAL || 46;
    var yaw = this.player.yaw || 0;
    var fx = Math.sin(yaw);
    var fz = -Math.cos(yaw);
    var stepX = 0, stepZ = 0, rightX = 0, rightZ = 0;
    if (Math.abs(fx) >= Math.abs(fz)) {
      stepX = fx >= 0 ? 1 : -1;
      rightZ = 1;
    } else {
      stepZ = fz >= 0 ? 1 : -1;
      rightX = 1;
    }

    var baseX = Math.floor(this.player.x + stepX * 4);
    var baseY = clamp(Math.floor(this.player.y), 2, 118);
    var baseZ = Math.floor(this.player.z + stepZ * 4);

    // Build 4x5 Obsidian frame facing player
    for (var v = 0; v < 5; v++) {
      for (var u = -1; u <= 2; u++) {
        var wx = baseX + rightX * u;
        var wy = baseY + v;
        var wz = baseZ + rightZ * u;
        var isBorder = (u === -1 || u === 2 || v === 0 || v === 4);
        this.world.setBlock(wx, wy, wz, isBorder ? obsidianId : B.AIR, { recordMod: true, ensureChunk: true });
      }
    }

    var lit = false;
    if (typeof this.world.tryActivatePortal === 'function') {
      lit = !!this.world.tryActivatePortal(baseX, baseY + 1, baseZ);
    }
    if (!lit) {
      for (var pv = 1; pv <= 3; pv++) {
        for (var pu = 0; pu <= 1; pu++) {
          this.world.setBlock(baseX + rightX * pu, baseY + pv, baseZ + rightZ * pu, portalId, { recordMod: true, ensureChunk: true });
        }
      }
    }

    this._audioCall('playFlint');
    this._audioCall('playPortal');
    var rd = this._getSettings().renderDist || 5;
    if (typeof this.world.updateAround === 'function') {
      this.world.updateAround(this.player.x, this.player.z, rd, 60, this._onMeshReady, this._onChunkUnload);
    }
    return { ok: true, pos: [baseX, baseY, baseZ] };
  };

  Game.prototype.buildEndPortal = function () {
    if (!this.world || !this.player) return { ok: false };
    var B = MC.BLOCKS || {};
    var frameId = B.END_PORTAL_FRAME || 61;
    var portalId = B.END_PORTAL || 62;
    var yaw = this.player.yaw || 0;
    var cx = Math.floor(this.player.x + Math.sin(yaw) * 5);
    var cy = clamp(Math.floor(this.player.y), 2, 118);
    var cz = Math.floor(this.player.z - Math.cos(yaw) * 5);

    for (var dx = -2; dx <= 2; dx++) {
      for (var dz = -2; dz <= 2; dz++) {
        var ax = Math.abs(dx), az = Math.abs(dz);
        if (ax === 2 && az === 2) continue;
        if (ax === 2 || az === 2) {
          var facing = dz === -2 ? 0 : (dz === 2 ? 1 : (dx === 2 ? 2 : 3));
          this.world.setBlock(cx + dx, cy, cz + dz, frameId, facing | 4);
        } else {
          this.world.setBlock(cx + dx, cy, cz + dz, portalId, 0);
        }
      }
    }
    this._audioCall('playEndPortalOpen');
    var rd = this._getSettings().renderDist || 5;
    if (typeof this.world.updateAround === 'function') {
      this.world.updateAround(this.player.x, this.player.z, rd, 60, this._onMeshReady, this._onChunkUnload);
    }
    return { ok: true, pos: [cx, cy, cz] };
  };

  Game.prototype.giveArmor = function (tier) {
    if (!this.player || !this.player.inventory) return 0;
    var I = MC.ITEMS || {};
    var t = String(tier || 'iron').toLowerCase();
    var ids;
    if (t === 'leather') {
      ids = [I.LEATHER_HELMET || 142, I.LEATHER_CHESTPLATE || 143, I.LEATHER_LEGGINGS || 144, I.LEATHER_BOOTS || 145];
    } else if (t === 'diamond') {
      ids = [I.DIAMOND_HELMET || 150, I.DIAMOND_CHESTPLATE || 151, I.DIAMOND_LEGGINGS || 152, I.DIAMOND_BOOTS || 153];
    } else {
      ids = [I.IRON_HELMET || 146, I.IRON_CHESTPLATE || 147, I.IRON_LEGGINGS || 148, I.IRON_BOOTS || 149];
    }
    var inv = this.player.inventory;
    if (!Array.isArray(inv.armor)) inv.armor = [null, null, null, null];
    for (var i = 0; i < 4; i++) {
      var id = ids[i];
      var info = (MC.Registry && typeof MC.Registry.getItemInfo === 'function') ? MC.Registry.getItemInfo(id) : null;
      var dur = (info && info.durability) ? info.durability : 100;
      inv.armor[i] = { id: id, count: 1, durability: dur, maxDurability: dur };
    }
    inv.dirty = true;
    if (this.ui && typeof this.ui.markInventoryDirty === 'function') this.ui.markInventoryDirty();
    return this._getArmorPoints();
  };

  Game.prototype.addXP = function (amount) {
    if (!this.player) return null;
    var amt = Math.max(1, Math.round(amount || 0));
    var res = null;
    if (typeof this.player.addXP === 'function') {
      res = this.player.addXP(amt, this.audio);
    } else {
      var lvl = typeof this.player.xpLevel === 'number' ? this.player.xpLevel : 0;
      var prog = typeof this.player.xpProgress === 'number' ? this.player.xpProgress : 0;
      var need = 7 + lvl * 2;
      var cur = prog * need + amt;
      var leveledUp = false;
      while (cur >= need) {
        cur -= need;
        lvl++;
        need = 7 + lvl * 2;
        leveledUp = true;
      }
      this.player.xpLevel = lvl;
      this.player.xpProgress = clamp(cur / need, 0, 0.9999);
      res = { leveledUp: leveledUp, level: lvl, progress: this.player.xpProgress };
    }
    this._audioCall('playXpOrb');
    if (res && res.leveledUp) this._audioCall('playLevelUp');
    return res;
  };

  Game.prototype.teleport = function (x, y, z) {
    if (!this.player || !isFinite(x) || !isFinite(y) || !isFinite(z)) return;
    this.player.x = x;
    this.player.y = y;
    this.player.z = z;
    this.player.vx = 0;
    this.player.vy = 0;
    this.player.vz = 0;
    this.player.fallDistance = 0;
    if (this.world) {
      var rd = this._getSettings().renderDist || 5;
      this.world.updateAround(x, z, rd, 120, this._onMeshReady, this._onChunkUnload);
    }
  };

  Game.prototype.spawnMob = function (type) {
    if (!this.entities || !this.player) return null;
    var yaw = this.player.yaw || 0;
    var sx = this.player.x + Math.sin(yaw) * 4.0;
    var sz = this.player.z - Math.cos(yaw) * 4.0;
    var sy = this.player.y + 0.5;
    if (this.world && typeof this.world.isSolid === 'function') {
      for (var y = Math.floor(sy + 4); y >= Math.max(2, Math.floor(sy - 6)); y--) {
        if (this.world.isSolid(Math.floor(sx), y - 1, Math.floor(sz)) &&
            !this.world.isSolid(Math.floor(sx), y, Math.floor(sz)) &&
            !this.world.isSolid(Math.floor(sx), y + 1, Math.floor(sz))) {
          sy = y;
          break;
        }
      }
    }
    return this.entities.spawnMob(type, sx, sy, sz);
  };

  Game.prototype.dropSelectedItem = function () {
    if (!this.player || !this.player.inventory || !this.entities) return;
    var sel = this.player.inventory.getSelected();
    if (!sel || !sel.id || sel.count <= 0) return;
    var itemId = sel.id;
    if (!this.player.inventory.consumeSelected(1)) return;

    var eye = this.player.getEyePosition();
    var fwd = this.player.getForward();
    this.entities.spawnDrop(
      eye[0] + fwd[0] * 0.7,
      eye[1] - 0.25,
      eye[2] + fwd[2] * 0.7,
      itemId,
      1,
      {
        vx: fwd[0] * 5.2,
        vy: Math.max(1.5, fwd[1] * 4.0 + 1.8),
        vz: fwd[2] * 5.2,
        pickupDelay: 1.5
      }
    );
    this.ui.markInventoryDirty();
  };

  Game.prototype._getCommandContext = function () {
    return {
      game: this,
      world: this.world,
      player: this.player,
      entities: this.entities,
      ui: this.ui,
      storage: this.storage,
      audio: this.audio
    };
  };

  Game.prototype.execCommand = function (line) {
    if (!MC.Commands || typeof MC.Commands.execute !== 'function') {
      return { ok: false, message: 'Commands module unavailable.' };
    }
    return MC.Commands.execute(line, this._getCommandContext());
  };

  // ==================== POINTER LOCK & INPUT EVENTS ====================
  Game.prototype._clearIntentionalUnlockTimer = function () {
    if (this._intentionalUnlockTimer) {
      clearTimeout(this._intentionalUnlockTimer);
      this._intentionalUnlockTimer = 0;
    }
  };

  Game.prototype._requestPointerLockSafe = function () {
    if (!this.canvas || typeof this.canvas.requestPointerLock !== 'function') return;
    this._clearIntentionalUnlockTimer();
    this._intentionalUnlock = false;
    if (document.pointerLockElement === this.canvas) {
      this.pointerLocked = true;
      return;
    }
    try {
      var res = this.canvas.requestPointerLock();
      if (res && typeof res.catch === 'function') {
        res.catch(function () {});
      }
    } catch (_) {}
  };

  Game.prototype._releasePointerLock = function () {
    this._clearIntentionalUnlockTimer();
    if (document.pointerLockElement && typeof document.exitPointerLock === 'function') {
      var self = this;
      this._intentionalUnlock = true;
      // Safety reset so browser unlock cooldown or missed events never leave _intentionalUnlock stuck
      this._intentionalUnlockTimer = setTimeout(function () {
        self._intentionalUnlockTimer = 0;
        if (document.pointerLockElement !== self.canvas) {
          self._intentionalUnlock = false;
        }
      }, 500);
      try {
        document.exitPointerLock();
      } catch (_) {
        this._intentionalUnlock = false;
        this._clearIntentionalUnlockTimer();
      }
    } else {
      this._intentionalUnlock = false;
    }
  };

  Game.prototype._clearInputs = function () {
    this.keys = Object.create(null);
    this.mouseButtons.left = false;
    this.mouseButtons.right = false;
    this._pendingAttackPress = false;
    this._pendingUsePress = false;
    this._pendingLookDx = 0;
    this._pendingLookDy = 0;
    this._dragLooking = false;
  };

  Game.prototype._bindGlobalEvents = function () {
    var self = this;

    window.addEventListener('resize', function () {
      if (self.renderer && typeof self.renderer.resize === 'function') {
        self.renderer.resize();
      }
    });

    document.addEventListener('pointerlockerror', function () {
      // Handled gracefully without uncaught errors (e.g., browser ESC unlock cooldown)
      self._clearIntentionalUnlockTimer();
      self._intentionalUnlock = false;
      self._dragLooking = false;
    });

    document.addEventListener('pointerlockchange', function () {
      var locked = document.pointerLockElement === self.canvas;
      var wasLocked = self.pointerLocked;
      self.pointerLocked = locked;
      self._clearIntentionalUnlockTimer();
      if (!locked) {
        self._lastPointerUnlockMs = performance.now();
        self._clearInputs();
        if (wasLocked) {
          if (self._intentionalUnlock) {
            self._intentionalUnlock = false;
          } else if (self.ui && self.ui.screen === 'playing') {
            self.pauseGame();
          }
        } else {
          self._intentionalUnlock = false;
        }
      } else {
        self._intentionalUnlock = false;
        self._dragLooking = false;
        self.mouseButtons.left = false;
        self.mouseButtons.right = false;
        self._pendingAttackPress = false;
        self._pendingUsePress = false;
      }
    });

    window.addEventListener('blur', function () {
      self._clearInputs();
    });

    window.addEventListener('beforeunload', function () {
      self.saveCurrentWorld(false);
    });

    // Canvas mouse controls
    this.canvas.addEventListener('contextmenu', function (e) {
      e.preventDefault();
    });

    this.canvas.addEventListener('mousedown', function (e) {
      self._preloadSfxOnce();
      if (self.ui.screen !== 'playing') return;
      if (self.ui.isV4ModalOpen && self.ui.isV4ModalOpen()) return;
      var curSettings = self._getSettings();
      self._audioCall('unlock');
      if (curSettings.musicEnabled) self._audioCall('startMusic');

      // Re-locking pointer must NOT trigger an accidental punch/mine or use action
      if (!self.pointerLocked) {
        self._requestPointerLockSafe();
        return;
      }

      if (e.button === 0) {
        self.mouseButtons.left = true;
        self._pendingAttackPress = true;
      } else if (e.button === 2) {
        if (self._activeBlueprint) {
          self.pasteActiveBlueprint();
          return;
        }
        self.mouseButtons.right = true;
        self._pendingUsePress = true;
      }
    });

    window.addEventListener('mouseup', function (e) {
      if (e.button === 0) {
        self.mouseButtons.left = false;
        self._dragLooking = false;
      } else if (e.button === 2) {
        self.mouseButtons.right = false;
      }
    });

    window.addEventListener('mousemove', function (e) {
      if (self.ui.screen !== 'playing') return;
      if (!self.pointerLocked && !self._dragLooking) return;
      var curSettings = self._getSettings();
      var rawSens = curSettings.sensitivity;
      var sens = (rawSens > 0.05) ? (BASE_MOUSE_SENS * rawSens) : rawSens;
      var dx = clamp(e.movementX || 0, -250, 250);
      var dy = clamp(e.movementY || 0, -250, 250);
      self._pendingLookDx += dx * sens;
      self._pendingLookDy -= dy * sens;
    });

    window.addEventListener('wheel', function (e) {
      if (self.ui.screen !== 'playing' || !self.player || !self.player.inventory) return;
      var delta = e.deltaY > 0 ? 1 : (e.deltaY < 0 ? -1 : 0);
      if (delta !== 0) {
        self.selectHotbarSlot(self.player.inventory.selectedSlot + delta);
      }
    }, { passive: true });

    // Keyboard controls
    window.addEventListener('keydown', function (e) {
      self._preloadSfxOnce();
      var code = e.code;
      var activeTag = document.activeElement ? document.activeElement.tagName : '';
      var typingInInput = activeTag === 'INPUT' || activeTag === 'TEXTAREA';

      // Quick 1-6 selection while Emote Wheel is open
      if (self.ui && self.ui._v4ModalActive === 'emote_wheel' && code >= 'Digit1' && code <= 'Digit6') {
        e.preventDefault();
        var eIdx = parseInt(code.charAt(5), 10) - 1;
        var eqEmotes = (MC.Shop && typeof MC.Shop.getEquipped === 'function' && MC.Shop.getEquipped().specs)
          ? MC.Shop.getEquipped().specs.emotes
          : [];
        var fallbackEmotes = [
          { id: 'emote_wave', name: 'Wave' }, { id: 'emote_cheer', name: 'Cheer' },
          { id: 'emote_dance', name: 'Dance' }, { id: 'emote_salute', name: 'Salute' },
          { id: 'emote_backflip', name: 'Backflip' }, { id: 'emote_sit', name: 'Sit' }
        ];
        var emList = (eqEmotes && eqEmotes.length > 0) ? eqEmotes : fallbackEmotes;
        if (emList[eIdx]) {
          self.ui.closeV4Modal();
          self.triggerEmote(emList[eIdx].id, emList[eIdx]);
        }
        return;
      }

      // F3 Debug toggle works anywhere outside title/inputs
      if (code === 'F3' && self.ui.screen !== 'title') {
        e.preventDefault();
        self.ui.toggleF3();
        return;
      }

      // F5 Camera perspective cycle (prevent browser reload)
      if (code === 'F5') {
        e.preventDefault();
        if (!typingInInput && self.ui.screen === 'playing' && self.player) {
          self.cycleCameraMode();
        }
        return;
      }

      // Escape handling across screens
      if (code === 'Escape') {
        if (self.ui && typeof self.ui.isV4ModalOpen === 'function' && self.ui.isV4ModalOpen()) {
          e.preventDefault();
          self.ui.closeV4Modal();
          return;
        }
        if (self.ui.screen === 'modal') {
          e.preventDefault();
          self.ui.closeModal();
          return;
        }
        if (self.ui.screen === 'chat') {
          e.preventDefault();
          self.ui.closeChat();
          return;
        }
        if (self.ui.screen === 'pause') {
          e.preventDefault();
          // Ignore duplicate Escape immediately following browser pointer-lock exit
          if (performance.now() - self._lastPointerUnlockMs < 150) return;
          self.resumeGame();
          return;
        }
        if (self.ui.screen === 'playing') {
          if (self._activeBlueprint) {
            e.preventDefault();
            self.selectBlueprint(null);
            if (self.ui) self.ui.showToast('Blueprint preview cleared.');
            return;
          }
          e.preventDefault();
          self.pauseGame();
          return;
        }
        return;
      }

      if (typingInInput) return;

      // B toggles Blueprints Panel
      if (code === 'KeyB' && !self.isPreview) {
        if (self.ui && self.ui._v4ModalActive === 'blueprints') {
          e.preventDefault();
          self.ui.closeV4Modal();
          return;
        }
        if (self.ui.screen === 'playing' && (!self.ui.isV4ModalOpen || !self.ui.isV4ModalOpen())) {
          e.preventDefault();
          self.openBlueprintsPanel();
          return;
        }
      }

      // G toggles Emote Wheel
      if (code === 'KeyG' && !self.isPreview) {
        if (self.ui && self.ui._v4ModalActive === 'emote_wheel') {
          e.preventDefault();
          self.ui.closeV4Modal();
          return;
        }
        if (self.ui.screen === 'playing' && (!self.ui.isV4ModalOpen || !self.ui.isV4ModalOpen())) {
          e.preventDefault();
          self.openEmoteWheel();
          return;
        }
      }

      if (self.ui && typeof self.ui.isV4ModalOpen === 'function' && self.ui.isV4ModalOpen()) return;

      // E toggles inventory / closes open modal
      if (code === 'KeyE') {
        if (self.ui.screen === 'modal') {
          e.preventDefault();
          self.ui.closeModal();
          return;
        }
        if (self.ui.screen === 'playing' && self.player) {
          e.preventDefault();
          if (MC.Advancements && typeof MC.Advancements.emit === 'function') {
            MC.Advancements.emit('open_inventory');
          }
          var modalType = self.player.gameMode === 'creative' ? 'creative' : 'inventory';
          self.openModal(modalType);
          return;
        }
      }

      // L toggles Advancements screen
      if (code === 'KeyL') {
        if (self.ui.screen === 'modal' && self.ui.activeModal === 'advancements') {
          e.preventDefault();
          self.ui.closeModal();
          return;
        }
        if (self.ui.screen === 'playing' && self.player) {
          e.preventDefault();
          self.openAdvancements();
          return;
        }
      }

      if (self.ui.screen !== 'playing') return;

      // Blueprint active preview controls: R rotate, Enter paste, Ctrl+Z or Z undo
      if (code === 'KeyR' && self._activeBlueprint) {
        e.preventDefault();
        self.rotateActiveBlueprint();
        return;
      }
      if (code === 'Enter' && self._activeBlueprint) {
        e.preventDefault();
        self.pasteActiveBlueprint();
        return;
      }
      if (code === 'KeyZ' && (e.ctrlKey || e.metaKey || self._activeBlueprint)) {
        if (self._bpUndoStack && self._bpUndoStack.length > 0) {
          e.preventDefault();
          self.undoBlueprint();
          return;
        }
      }

      // Voice Chat Mute (M)
      if (code === 'KeyM' && MC.Voice && typeof MC.Voice.toggleMute === 'function') {
        e.preventDefault();
        MC.Voice.toggleMute();
        var vstM = typeof MC.Voice.getState === 'function' ? MC.Voice.getState() : null;
        if (self.ui) self.ui.showToast('Voice Mic: ' + (vstM && vstM.muted ? 'Muted' : 'Unmuted'));
        return;
      }

      // V: Push-To-Talk when Voice Chat is enabled; otherwise cycles camera perspective
      if (code === 'KeyV' && self.player) {
        e.preventDefault();
        if (MC.Voice && typeof MC.Voice.isEnabled === 'function' && MC.Voice.isEnabled()) {
          if (typeof MC.Voice.setPushToTalkActive === 'function') {
            MC.Voice.setPushToTalkActive(true);
          }
        } else {
          self.cycleCameraMode();
        }
        return;
      }

      // Slash / Chat
      if (e.key === '/' || code === 'Slash') {
        e.preventDefault();
        self._clearInputs();
        self._releasePointerLock();
        self.ui.openChat('/');
        return;
      }
      if (code === 'KeyT') {
        e.preventDefault();
        self._clearInputs();
        self._releasePointerLock();
        self.ui.openChat('');
        return;
      }

      // Hotbar keys 1..9
      if (code >= 'Digit1' && code <= 'Digit9') {
        var idx = parseInt(code.charAt(5), 10) - 1;
        self.selectHotbarSlot(idx);
        return;
      }

      // Drop selected item
      if (code === 'KeyQ') {
        e.preventDefault();
        self.dropSelectedItem();
        return;
      }

      if (code === 'Space') e.preventDefault();
      self.keys[code] = true;
    });

    window.addEventListener('keyup', function (e) {
      delete self.keys[e.code];
      if (e.code === 'KeyV' && MC.Voice && typeof MC.Voice.setPushToTalkActive === 'function') {
        MC.Voice.setPushToTalkActive(false);
      }
    });
  };

  // ==================== MAIN LOOP ====================
  Game.prototype._loop = function (nowMs) {
    this._rafId = requestAnimationFrame(this._loopBound);

    var rawDt = (nowMs - this._lastFrameMs) / 1000;
    this._lastFrameMs = nowMs;
    var dt = clamp(isFinite(rawDt) && rawDt > 0 ? rawDt : 0.016, 0, 0.05);

    this.timeSec += dt;
    this._fpsFrames++;
    this._fpsAccum += dt;
    if (this._fpsAccum >= 0.5) {
      this.fps = this._fpsFrames / this._fpsAccum;
      this._fpsFrames = 0;
      this._fpsAccum = 0;
    }

    var settings = this._getSettings();

    if (this.isPreview) {
      this._tickPreview(dt, settings);
    } else {
      this._tickGameplay(dt, settings);
    }
  };

  Game.prototype._tickPreview = function (dt, settings) {
    this.previewAngle += dt * 0.14;
    this.dayTime = (this.dayTime + dt / (DAY_CYCLE_SEC * 2)) % 1;

    var radius = 14;
    var camX = this.previewCenter.x + Math.sin(this.previewAngle) * radius;
    var camZ = this.previewCenter.z + Math.cos(this.previewAngle) * radius;
    var camY = this.previewCenter.y + 4 + Math.sin(this.previewAngle * 0.7) * 2.0;

    // Look inward toward previewCenter
    var toX = this.previewCenter.x - camX;
    var toY = (this.previewCenter.y - 3) - camY;
    var toZ = this.previewCenter.z - camZ;
    var horiz = Math.hypot(toX, toZ) || 1;
    var yaw = Math.atan2(toX, -toZ);
    var pitch = Math.atan2(toY, horiz);

    var rd = Math.min(5, settings.renderDist);
    if (this.world) {
      this.world.updateAround(this.previewCenter.x, this.previewCenter.z, rd, 6, this._onMeshReady, this._onChunkUnload);
    }

    this._audioCall('updateListener', camX, camY, camZ, yaw, pitch);
    this._audioCall('setAmbientState', {
      underwater: false,
      inNether: false,
      inEnd: false,
      weather: 'clear',
      caveDepth: 0,
      dragonActive: false
    });

    if (this.renderer) {
      this.renderer.render({
        camPos: [camX, camY, camZ],
        yaw: yaw,
        pitch: pitch,
        fovDeg: settings.fovDeg,
        timeSec: this.timeSec,
        dayTime: this.dayTime,
        renderDist: rd,
        dimension: 'overworld',
        weather: 'clear',
        underwater: 0,
        bowCharge: 0,
        damageTilt: 0,
        portalAlpha: 0,
        sprinting: false,
        cameraMode: 0,
        player: null,
        playerSkin: settings.playerSkin || 'steve',
        entities: null,
        world: this.world,
        targetBlock: null,
        crackStage: -1,
        boxes: [],
        heldItem: null,
        settings: {
          clouds: !!settings.clouds,
          smoothLighting: !!settings.smoothLighting,
          particles: !!settings.particles,
          viewBobbing: !!settings.viewBobbing,
          playerSkin: settings.playerSkin || 'steve'
        }
      });
    }
  };

  Game.prototype._tickAmbientParticles = function (dt, settings) {
    if (!settings || !settings.particles || !this.world || !this.player || !this.entities) return;
    var particles = this.entities.particles;
    if (!Array.isArray(particles)) return;
    if (particles.length > 420) return;

    this._ambientParticleAccum += dt;
    this._campfireCrackleTimer = Math.max(0, this._campfireCrackleTimer - dt);
    if (this._ambientParticleAccum < 0.1) return;
    this._ambientParticleAccum = 0;

    var B = MC.BLOCKS || {};
    var BI = MC.BIOMES || {};
    var CAMPFIRE_ID = B.CAMPFIRE || 92;
    var JUKEBOX_ID = B.JUKEBOX || 89;
    var ENDER_CHEST_ID = B.ENDER_CHEST || 88;

    var px = this.player.x;
    var py = this.player.y;
    var pz = this.player.z;
    var pbx = Math.floor(px);
    var pby = Math.floor(py);
    var pbz = Math.floor(pz);

    var self = this;
    function pushParticle(p) {
      if (particles.length >= 480) particles.shift();
      particles.push(p);
    }

    function emitCampfireEffects(wx, wy, wz) {
      var shade = 0.24 + Math.random() * 0.16;
      pushParticle({
        x: wx + 0.35 + Math.random() * 0.3,
        y: wy + 0.65,
        z: wz + 0.35 + Math.random() * 0.3,
        vx: (Math.random() - 0.5) * 0.25,
        vy: 1.35 + Math.random() * 0.85,
        vz: (Math.random() - 0.5) * 0.25,
        size: 0.24 + Math.random() * 0.16,
        gravity: -0.25,
        age: 0,
        maxAge: 1.7 + Math.random() * 0.9,
        color: [shade, shade, shade, 0.62],
        fullBright: false,
        rotY: Math.random() * 6.28,
        rotX: 0,
        spin: (Math.random() - 0.5) * 1.2,
        bounce: 0,
        kind: 'smoke'
      });
      if (Math.random() < 0.35) {
        pushParticle({
          x: wx + 0.3 + Math.random() * 0.4,
          y: wy + 0.45,
          z: wz + 0.3 + Math.random() * 0.4,
          vx: (Math.random() - 0.5) * 0.7,
          vy: 1.4 + Math.random() * 1.1,
          vz: (Math.random() - 0.5) * 0.7,
          size: 0.08,
          gravity: 1.2,
          age: 0,
          maxAge: 0.6 + Math.random() * 0.4,
          color: [1.0, 0.52 + Math.random() * 0.3, 0.12, 1.0],
          fullBright: true,
          rotY: 0,
          rotX: 0,
          spin: 4,
          bounce: 0,
          kind: 'ember'
        });
      }
      if (self._campfireCrackleTimer <= 0) {
        self._campfireCrackleTimer = 1.6 + Math.random() * 1.4;
        self._audioCall('playCampfireCrackle', wx + 0.5, wy + 0.5, wz + 0.5);
      }
    }

    function emitJukeboxNote(wx, wy, wz) {
      var h = (self.timeSec * 0.55 + Math.random() * 0.25) % 1;
      var s = 0.95, l = 0.6;
      var q = l < 0.5 ? l * (1 + s) : l + s - l * s;
      var p2 = 2 * l - q;
      var hue2rgb = function (t) {
        if (t < 0) t += 1;
        if (t > 1) t -= 1;
        if (t < 1 / 6) return p2 + (q - p2) * 6 * t;
        if (t < 1 / 2) return q;
        if (t < 2 / 3) return p2 + (q - p2) * (2 / 3 - t) * 6;
        return p2;
      };
      pushParticle({
        x: wx + 0.35 + Math.random() * 0.3,
        y: wy + 1.2,
        z: wz + 0.35 + Math.random() * 0.3,
        vx: (Math.random() - 0.5) * 0.35,
        vy: 1.15 + Math.random() * 0.45,
        vz: (Math.random() - 0.5) * 0.35,
        size: 0.19,
        gravity: -0.15,
        age: 0,
        maxAge: 1.0,
        color: [hue2rgb(h + 1 / 3), hue2rgb(h), hue2rgb(h - 1 / 3), 1.0],
        fullBright: true,
        rotY: 0,
        rotX: 0,
        spin: 0,
        bounce: 0,
        kind: 'note'
      });
    }

    function emitEnderChestSparkle(wx, wy, wz) {
      if (typeof self.entities.spawnPortalParticle === 'function') {
        self.entities.spawnPortalParticle(
          wx + 0.5 + (Math.random() - 0.5) * 1.1,
          wy + 0.4 + Math.random() * 0.8,
          wz + 0.5 + (Math.random() - 0.5) * 1.1
        );
      } else {
        pushParticle({
          x: wx + 0.5 + (Math.random() - 0.5) * 1.1,
          y: wy + 0.4 + Math.random() * 0.8,
          z: wz + 0.5 + (Math.random() - 0.5) * 1.1,
          vx: (Math.random() - 0.5) * 0.6,
          vy: (Math.random() - 0.3) * 0.6,
          vz: (Math.random() - 0.5) * 0.6,
          size: 0.1,
          gravity: -0.1,
          age: 0,
          maxAge: 0.85,
          color: [0.68, 0.18, 0.96, 0.92],
          fullBright: true,
          rotY: 0,
          rotX: 0,
          spin: 3,
          bounce: 0,
          kind: 'portal'
        });
      }
    }

    // 1. Scan active block entities (Campfire / Jukebox) cleanly within 18 blocks
    var seenKeys = Object.create(null);
    var beMap = this.world.blockEntities;
    if (beMap && typeof beMap.forEach === 'function') {
      beMap.forEach(function (be, key) {
        if (!be || typeof key !== 'string') return;
        var parts = key.split(',');
        if (parts.length < 3) return;
        var wx = parseInt(parts[0], 10);
        var wy = parseInt(parts[1], 10);
        var wz = parseInt(parts[2], 10);
        if (!isFinite(wx) || !isFinite(wy) || !isFinite(wz)) return;
        var dx = wx - px, dy = wy - py, dz = wz - pz;
        if (dx * dx + dy * dy + dz * dz > 324) return;
        seenKeys[key] = true;
        if (be.type === 'campfire' && Math.random() < 0.7) {
          var metaC = self.world.getMeta ? (self.world.getMeta(wx, wy, wz) || 0) : 4;
          if (metaC & 4) emitCampfireEffects(wx, wy, wz);
        } else if (be.type === 'jukebox' && be.discId > 0 && Math.random() < 0.45) {
          emitJukeboxNote(wx, wy, wz);
        }
      });
    }

    // 2. Lightweight random neighborhood probes for Campfires, Jukeboxes, and Ender Chests
    if (typeof this.world.getBlock === 'function') {
      for (var p = 0; p < 20; p++) {
        var rx = pbx + Math.floor((Math.random() - 0.5) * 20);
        var ry = clamp(pby + Math.floor((Math.random() - 0.4) * 10), 1, 126);
        var rz = pbz + Math.floor((Math.random() - 0.5) * 20);
        var bid = this.world.getBlock(rx, ry, rz);
        if (bid === ENDER_CHEST_ID) {
          emitEnderChestSparkle(rx, ry, rz);
        } else if (bid === CAMPFIRE_ID) {
          var ck = rx + ',' + ry + ',' + rz;
          if (!seenKeys[ck]) {
            var cm = this.world.getMeta ? (this.world.getMeta(rx, ry, rz) || 0) : 4;
            if (cm & 4) emitCampfireEffects(rx, ry, rz);
          }
        } else if (bid === JUKEBOX_ID) {
          var jk = rx + ',' + ry + ',' + rz;
          if (!seenKeys[jk]) {
            var jm = this.world.getMeta ? (this.world.getMeta(rx, ry, rz) || 0) : 0;
            if (jm & 1) emitJukeboxNote(rx, ry, rz);
          }
        }
      }
    }

    // 3. Biome ambient particles (Cherry Grove petals, Crimson/Warped/Soul Sand Valley spores)
    var biome = this.world.getBiome ? this.world.getBiome(pbx, pbz) : 2;
    var dim = this.world.dimension || 'overworld';

    if (dim === 'overworld' && biome === (BI.CHERRY_GROVE || 15)) {
      for (var cp = 0; cp < 2; cp++) {
        pushParticle({
          x: px + (Math.random() - 0.5) * 22,
          y: py + 3 + Math.random() * 9,
          z: pz + (Math.random() - 0.5) * 22,
          vx: 0.45 + (Math.random() - 0.5) * 0.6,
          vy: -(0.65 + Math.random() * 0.45),
          vz: 0.25 + (Math.random() - 0.5) * 0.6,
          size: 0.13 + Math.random() * 0.06,
          gravity: 0.05,
          age: 0,
          maxAge: 2.6 + Math.random() * 1.4,
          color: [0.98, 0.72 + Math.random() * 0.1, 0.84, 0.92],
          fullBright: false,
          rotY: Math.random() * 6.28,
          rotX: Math.random() * 6.28,
          spin: (Math.random() - 0.5) * 3.5,
          bounce: 0,
          kind: 'petal'
        });
      }
    } else if (dim === 'nether') {
      if (biome === (BI.CRIMSON_FOREST || 16)) {
        pushParticle({
          x: px + (Math.random() - 0.5) * 20,
          y: py + (Math.random() - 0.3) * 10,
          z: pz + (Math.random() - 0.5) * 20,
          vx: (Math.random() - 0.5) * 0.4,
          vy: 0.25 + Math.random() * 0.35,
          vz: (Math.random() - 0.5) * 0.4,
          size: 0.09,
          gravity: -0.05,
          age: 0,
          maxAge: 2.2 + Math.random() * 1.2,
          color: [0.88, 0.18, 0.22, 0.85],
          fullBright: true,
          rotY: 0,
          rotX: 0,
          spin: 1.5,
          bounce: 0,
          kind: 'spore'
        });
      } else if (biome === (BI.WARPED_FOREST || 17)) {
        pushParticle({
          x: px + (Math.random() - 0.5) * 20,
          y: py + (Math.random() - 0.3) * 10,
          z: pz + (Math.random() - 0.5) * 20,
          vx: (Math.random() - 0.5) * 0.4,
          vy: 0.25 + Math.random() * 0.35,
          vz: (Math.random() - 0.5) * 0.4,
          size: 0.09,
          gravity: -0.05,
          age: 0,
          maxAge: 2.2 + Math.random() * 1.2,
          color: [0.14, 0.84, 0.78, 0.88],
          fullBright: true,
          rotY: 0,
          rotX: 0,
          spin: 1.5,
          bounce: 0,
          kind: 'spore'
        });
      } else if (biome === (BI.SOUL_SAND_VALLEY || 18)) {
        pushParticle({
          x: px + (Math.random() - 0.5) * 22,
          y: py + (Math.random() - 0.2) * 10,
          z: pz + (Math.random() - 0.5) * 22,
          vx: (Math.random() - 0.5) * 0.5,
          vy: -0.25 + (Math.random() - 0.5) * 0.3,
          vz: (Math.random() - 0.5) * 0.5,
          size: 0.08 + Math.random() * 0.05,
          gravity: 0.02,
          age: 0,
          maxAge: 2.4 + Math.random() * 1.2,
          color: [0.68, 0.75, 0.80, 0.72],
          fullBright: false,
          rotY: Math.random() * 6.28,
          rotX: 0,
          spin: 1.0,
          bounce: 0,
          kind: 'ash'
        });
      }
    }
  };

  Game.prototype._tickGameplay = function (dt, settings) {
    var self = this;
    var isPaused = this.ui.screen === 'pause';
    var isInteractive = this.ui.screen === 'playing';
    var rd = settings.renderDist;

    // Stream chunks around player even while modals are open (async MeshWorker + sync fallback)
    if (this.world && this.player) {
      this._updateWorldChunksWithWorker(this.player.x, this.player.z, rd, 6);
    }

    if (!isPaused && this.world && this.player) {
      // Advance 10-minute Minecraft-style day/night cycle
      var nextDayTime = this.dayTime + dt / DAY_CYCLE_SEC;
      if (nextDayTime >= 1.0) {
        this.dayCount += Math.floor(nextDayTime);
        nextDayTime = nextDayTime % 1.0;
      }
      this.dayTime = nextDayTime;

      // Weather cycle
      this.weatherTimer -= dt;
      if (this.weatherTimer <= 0) {
        if (this.weather !== 'clear') {
          this.weather = 'clear';
          this.weatherTimer = 240 + Math.random() * 240;
        } else {
          var biome = this.world.getBiome ? this.world.getBiome(Math.floor(this.player.x), Math.floor(this.player.z)) : 2;
          var isCold = MC.BIOMES && (biome === MC.BIOMES.TAIGA || biome === MC.BIOMES.MOUNTAINS);
          var isDry = MC.BIOMES && biome === MC.BIOMES.DESERT;
          this.weather = isDry ? 'clear' : (isCold ? 'snow' : 'rain');
          this.weatherTimer = 90 + Math.random() * 120;
        }
      }

      // Build input snapshot (zeroed when modal/chat/death open)
      var input = isInteractive ? {
        forward: !!(this.keys.KeyW || this.keys.ArrowUp),
        back: !!(this.keys.KeyS || this.keys.ArrowDown),
        left: !!(this.keys.KeyA || this.keys.ArrowLeft),
        right: !!(this.keys.KeyD || this.keys.ArrowRight),
        jump: !!this.keys.Space,
        crouch: !!(this.keys.ShiftLeft || this.keys.ShiftRight),
        sprint: !!(this.keys.ControlLeft || this.keys.ControlRight),
        attack: this.mouseButtons.left,
        attackJustPressed: this._pendingAttackPress,
        use: this.mouseButtons.right,
        useJustPressed: this._pendingUsePress,
        lookDx: this._pendingLookDx,
        lookDy: this._pendingLookDy
      } : {
        forward: false, back: false, left: false, right: false,
        jump: false, crouch: false, sprint: false,
        attack: false, attackJustPressed: false,
        use: false, useJustPressed: false,
        lookDx: 0, lookDy: 0
      };

      this._pendingAttackPress = false;
      this._pendingUsePress = false;
      this._pendingLookDx = 0;
      this._pendingLookDy = 0;

      // Tick sleep fade & dawn transition
      this._tickSleep(dt);

      // Tick World (fluid flow, furnaces, crops, redstone, grass spread)
      if (typeof this.world.tick === 'function') {
        this.world.tick(dt, [this.player.x, this.player.y, this.player.z], this.entities, this.audio);
      }

      // Redstone tick updates (10 Hz redstone cadence when exposed separately)
      if (typeof this.world.tickRedstone === 'function') {
        this._redstoneAccum += dt;
        if (this._redstoneAccum >= 0.1) {
          var rsDt = this._redstoneAccum;
          this._redstoneAccum = 0;
          this.world.tickRedstone(rsDt, this.entities, this.audio);
        }
      }

      // v4 Automation Redstone (Hoppers, Dispensers, Droppers, Observers, Comparators)
      if (typeof this.world.tickAutomation === 'function') {
        this.world.tickAutomation(dt, this.entities, this.audio);
      }

      // v4 Pre-player right-click intercepts (Bell, Hopper/Dispenser/Dropper containers)
      if (input.useJustPressed && isInteractive && this._handleV4BlockInteract()) {
        input.useJustPressed = false;
        input.use = false;
      }

      // Track block being mined before player.update so we detect completion cleanly
      var preMineTb = (this.player && this.player.targetBlock) ? this.player.targetBlock : null;
      var preMineBid = (preMineTb && this.world && typeof this.world.getBlock === 'function')
        ? this.world.getBlock(preMineTb[0], preMineTb[1], preMineTb[2])
        : 0;

      // Snapshot alive mobs before player/entity tick for mob_kill & boss_kill rewards
      var preAliveMobs = this._snapshotAliveMobs();

      // Sync viewBobbing & skin onto player
      this.player.viewBobbing = !!settings.viewBobbing;
      this.player.skin = settings.playerSkin || 'steve';
      this.player.playerSkin = settings.playerSkin || 'steve';

      // Tick Player
      this.player.update(dt, input, this.world, this.entities, this.audio, {
        dayTime: this.dayTime,
        settings: settings,
        onMessage: function (msg) {
          if (self.ui && msg) self.ui.addChatMessage(msg, 'sys');
        },
        onActionbar: function (msg, rainbow) {
          if (self.ui && typeof self.ui.showActionbar === 'function') {
            self.ui.showActionbar(msg, !!rainbow);
          } else if (self.ui && typeof self.ui.showToast === 'function') {
            self.ui.showToast(msg);
          }
        },
        onOpenUI: function (uiType, info) {
          if (uiType === 'enchanting' || uiType === 'enchant') {
            var ex = info ? (Array.isArray(info) ? info[0] : info.x) : Math.floor(self.player.x);
            var ey = info ? (Array.isArray(info) ? info[1] : info.y) : Math.floor(self.player.y);
            var ez = info ? (Array.isArray(info) ? info[2] : info.z) : Math.floor(self.player.z);
            var bp = (info && typeof info.bookshelfPower === 'number') ? info.bookshelfPower : undefined;
            self.openEnchanting(ex, ey, ez, bp);
            return;
          }
          if (uiType === 'trading' || uiType === 'trade' || uiType === 'villager') {
            self.openTrading(info && info.villager ? info.villager : info);
            return;
          }
          if (uiType === 'anvil') {
            self.openAnvil();
            return;
          }
          if (uiType === 'brewing' || uiType === 'brewing_stand') {
            var bx = info ? (Array.isArray(info) ? info[0] : info.x) : Math.floor(self.player.x);
            var by = info ? (Array.isArray(info) ? info[1] : info.y) : Math.floor(self.player.y);
            var bz = info ? (Array.isArray(info) ? info[2] : info.z) : Math.floor(self.player.z);
            self.openBrewingStand(bx, by, bz);
            return;
          }
          if (uiType === 'ender_chest' || uiType === 'enderchest') {
            self.openEnderChest();
            return;
          }
          if (uiType === 'sign' || uiType === 'sign_editor') {
            var sx = info ? (Array.isArray(info) ? info[0] : info.x) : Math.floor(self.player.x);
            var sy = info ? (Array.isArray(info) ? info[1] : info.y) : Math.floor(self.player.y);
            var sz = info ? (Array.isArray(info) ? info[2] : info.z) : Math.floor(self.player.z);
            self.openSignEditor(sx, sy, sz);
            return;
          }
          var pos = info ? (Array.isArray(info) ? info : [info.x, info.y, info.z]) : null;
          self.openModal(uiType, pos);
        },
        onOpenEnchanting: function (wx, wy, wz, power) {
          self.openEnchanting(wx, wy, wz, power);
        },
        onOpenTrading: function (villagerMob) {
          self.openTrading(villagerMob);
        },
        onInteractVillager: function (villagerMob) {
          self.openTrading(villagerMob);
        },
        onOpenAnvil: function () {
          self.openAnvil();
        },
        onOpenBrewingStand: function (wx, wy, wz) {
          self.openBrewingStand(wx, wy, wz);
        },
        onOpenEnderChest: function () {
          self.openEnderChest();
        },
        onOpenSignEditor: function (wx, wy, wz) {
          self.openSignEditor(wx, wy, wz);
        },
        onDimensionTravel: function (nextDim) {
          var target = (nextDim === 'nether' || nextDim === 'overworld' || nextDim === 'end')
            ? nextDim
            : ((self.world && (self.world.dimension === 'nether' || self.world.dimension === 'end')) ? 'overworld' : 'nether');
          self.setDimension(target);
        },
        onSleep: function () {
          self.triggerSleep();
        }
      });
      this._syncPlayerModeAliases();

      // End Portal & End Exit Portal transition fallback check
      var endPortalId = (MC.BLOCKS && MC.BLOCKS.END_PORTAL) ? MC.BLOCKS.END_PORTAL : 62;
      if (!this.player.dead && !(this.player.portalCooldown > 0) && typeof this.world.getBlock === 'function') {
        var pbx = Math.floor(this.player.x);
        var pby = Math.floor(this.player.y + 0.15);
        var pbz = Math.floor(this.player.z);
        if (this.world.getBlock(pbx, pby, pbz) === endPortalId || this.world.getBlock(pbx, pby - 1, pbz) === endPortalId) {
          this.setDimension((this.world.dimension === 'end') ? 'overworld' : 'end');
        }
      }

      // Splash sound + particles when entering water
      if (this.player.inWater && !this._wasInWater && this.player.vy < -2.0) {
        this._audioCall('playSplash');
        if (this.entities && settings.particles && typeof this.entities.spawnSplash === 'function') {
          this.entities.spawnSplash(this.player.x, this.player.y + 0.5, this.player.z);
        }
      }
      this._wasInWater = !!this.player.inWater;

      // Check player death transition
      if (this.player.dead && !this._wasDead) {
        this._wasDead = true;
        this._clearInputs();
        this._releasePointerLock();
        var cause = this.player.inLava ? 'You tried to swim in lava.'
          : (this.player.headInWater && this.player.air <= 0 ? 'You drowned.'
          : (this.player.y < -10 ? 'You fell out of the world.' : 'You were slain.'));
        this.ui.showDeathScreen(cause, [this.player.x, this.player.y, this.player.z]);
      }

      // Tick Entities (mobs, drops, TNT, arrows, particles)
      if (this.entities) {
        if (!settings.particles && this.entities.particles && this.entities.particles.length > 0) {
          this.entities.particles.length = 0;
        }
        this._tickAmbientParticles(dt, settings);
        this.entities.update(dt, this.world, this.player, this.dayTime, this.audio);
      }

      // Tick Multiplayer 20 Hz sync & 60 fps remote avatar interpolation
      if (MC.Multiplayer && typeof MC.Multiplayer.tick === 'function') {
        MC.Multiplayer.tick(dt, this.player, this.world);
      }

      // v4 Gameplay rewards, Sculk/Amethyst/Warden Darkness, Voice, Blueprints, MiniGames & Platform stats
      this._tickV4Gameplay(dt, preMineTb, preMineBid, preAliveMobs);

      // Auto-save every 30s
      this.autoSaveTimer += dt;
      if (this.autoSaveTimer >= AUTO_SAVE_INTERVAL) {
        this.autoSaveTimer = 0;
        this.saveCurrentWorld(false);
      }
    }

    // Gather camera, lighting, boss, and spatial audio state
    var camPos = this.player ? this.player.getEyePosition() : [0, 64, 0];
    var ex = Math.floor(camPos[0]), ey = Math.floor(camPos[1]), ez = Math.floor(camPos[2]);
    var skyLight = (this.world && this.world.getSkyLight) ? this.world.getSkyLight(ex, ey, ez) : 15;
    var blockLight = (this.world && this.world.getBlockLight) ? this.world.getBlockLight(ex, ey, ez) : 0;
    var underwater = this.player ? this.player.getUnderwaterState() : 0;
    var boxes = this.entities ? (this.entities.boxes || this.entities.getRenderBoxes(this.world)) : [];
    var heldItem = this.player ? this.player.getHeldItemState(this.world) : null;
    var activeDim = (this.world && this.world.dimension) ? this.world.dimension : 'overworld';
    var activeBoss = (this.entities && typeof this.entities.getActiveBoss === 'function')
      ? this.entities.getActiveBoss(camPos)
      : null;
    if (activeDim !== 'end' && activeBoss && activeBoss.name === 'Ender Dragon') {
      activeBoss = null;
    }

    // Detect Ender Dragon defeat transition in The End
    if (activeDim === 'end') {
      if (activeBoss && activeBoss.name === 'Ender Dragon') {
        this._dragonWasAlive = true;
      } else if (this._dragonWasAlive) {
        this._dragonWasAlive = false;
        this.world.dragonDefeated = true;
        if (MC.Advancements && typeof MC.Advancements.emit === 'function') {
          MC.Advancements.emit('kill_dragon');
        }
        if (typeof this.world.buildEndExitPortal === 'function') {
          this.world.buildEndExitPortal();
        }
        if (this.ui) {
          this.ui.addChatMessage('The Ender Dragon has been defeated! Enter the End Exit Portal to return to the Overworld.', 'sys');
        }
      }
    }

    // Update Spatial Audio listener & ambient soundscape every frame
    var caveDepth = 0;
    if (activeDim === 'overworld' && skyLight <= 2 && camPos[1] < 58) {
      caveDepth = clamp((58 - camPos[1]) / 46, 0, 1);
    }
    this._audioCall(
      'updateListener',
      camPos[0],
      camPos[1],
      camPos[2],
      this.player ? this.player.yaw : 0,
      this.player ? this.player.pitch : 0
    );
    this._audioCall('setAmbientState', {
      underwater: underwater > 0,
      inNether: activeDim === 'nether',
      inEnd: activeDim === 'end',
      weather: activeDim === 'overworld' ? this.weather : 'clear',
      caveDepth: caveDepth,
      dragonActive: !!(activeBoss && activeDim === 'end')
    });

    var bowCharge = (this.player && typeof this.player.bowCharge === 'number') ? clamp(this.player.bowCharge, 0, 1) : 0;
    var damageTilt = (this.player && typeof this.player.damageTilt === 'number') ? this.player.damageTilt : 0;
    var portalAlpha = this.player
      ? clamp(typeof this.player.portalAlpha === 'number' ? this.player.portalAlpha : ((this.player.portalTimer || 0) / 2.5), 0, 1)
      : 0;
    var sleepAlpha = clamp(Math.max(this._sleepAlpha || 0, (this.player && this.player.sleepFade) || 0), 0, 1);

    // Decorate remote players with Voice speaking indicator, cosmetics & active emotes
    var remotePlayersV4 = null;
    if (MC.Multiplayer && typeof MC.Multiplayer.getRemotePlayers === 'function') {
      var rawRp = MC.Multiplayer.getRemotePlayers(activeDim);
      if (Array.isArray(rawRp)) {
        remotePlayersV4 = rawRp;
        for (var rpi = 0; rpi < remotePlayersV4.length; rpi++) {
          var rp = remotePlayersV4[rpi];
          if (!rp) continue;
          var rpid = rp.peerId || rp.id;
          rp.speaking = !!(MC.Voice && typeof MC.Voice.isPeerSpeaking === 'function' && MC.Voice.isPeerSpeaking(rpid));
          if (this._remoteCosmetics[rpid]) {
            rp.cosmetics = Object.assign({}, rp.cosmetics || {}, this._remoteCosmetics[rpid]);
          }
          var rem = this._remoteEmotes[rpid];
          if (rem && rem.until > this.timeSec) {
            rp.activeEmote = rem.id;
          } else if (rem) {
            delete this._remoteEmotes[rpid];
          }
        }
      }
    }

    // Dynamic Held Light (Torch, Lantern, Glowstone, Soul Torch, etc.)
    if (this.renderer && typeof this.renderer.setDynamicLight === 'function' && MC.Graphics && typeof MC.Graphics.getHeldLightInfo === 'function') {
      var heldIdNow = (heldItem && heldItem.id) ? heldItem.id : (this.player && this.player.inventory && this.player.inventory.getSelectedItem && this.player.inventory.getSelectedItem() ? this.player.inventory.getSelectedItem().id : 0);
      var lightInfo = heldIdNow ? MC.Graphics.getHeldLightInfo(heldIdNow) : null;
      if (lightInfo && lightInfo.radius > 0) {
        var col = lightInfo.color || [lightInfo.r != null ? lightInfo.r : 1.0, lightInfo.g != null ? lightInfo.g : 0.85, lightInfo.b != null ? lightInfo.b : 0.55];
        this.renderer.setDynamicLight(camPos[0], camPos[1] - 0.25, camPos[2], col[0], col[1], col[2], lightInfo.radius);
      } else {
        this.renderer.setDynamicLight(null);
      }
    }

    // Render 3D Frame
    if (this.renderer) {
      this.renderer.render({
        camPos: camPos,
        yaw: this.player ? this.player.yaw : 0,
        pitch: this.player ? this.player.pitch : 0,
        fovDeg: settings.fovDeg,
        timeSec: this.timeSec,
        dayTime: this.dayTime,
        renderDist: rd,
        dimension: activeDim,
        weather: this.weather,
        underwater: underwater,
        bowCharge: bowCharge,
        damageTilt: damageTilt,
        portalAlpha: portalAlpha,
        darknessStrength: (this.player && typeof this.player.darknessStrength === 'number') ? this.player.darknessStrength : 0,
        sprinting: !!(this.player && this.player.sprinting),
        gliding: !!(this.player && this.player.gliding),
        nightVision: !!(this.player && typeof this.player.hasEffect === 'function' && this.player.hasEffect('night_vision')),
        invisible: !!(this.player && typeof this.player.hasEffect === 'function' && this.player.hasEffect('invisibility')),
        cameraMode: this.player ? (this.player.cameraMode || 0) : 0,
        player: this.player,
        playerSkin: settings.playerSkin || 'steve',
        remotePlayers: remotePlayersV4,
        entities: this.entities,
        world: this.world,
        targetBlock: this.player ? this.player.targetBlock : null,
        crackStage: this.player ? this.player.crackStage : -1,
        boxes: boxes,
        heldItem: heldItem,
        settings: {
          clouds: !!settings.clouds,
          smoothLighting: !!settings.smoothLighting,
          particles: !!settings.particles,
          viewBobbing: !!settings.viewBobbing,
          playerSkin: settings.playerSkin || 'steve'
        }
      });
    }

    // Update HUD, Boss Health Bar & Debug Overlay
    if (this.ui && this.player && this.world) {
      var biomeId = this.world.getBiome ? this.world.getBiome(ex, ez) : 2;
      var entStats = this.entities && this.entities.getStats ? this.entities.getStats() : null;
      var entTotal = entStats ? (entStats.mobs + entStats.drops + entStats.tnts + entStats.arrows + (entStats.xpOrbs || 0)) : 0;
      var tb = this.player.targetBlock;
      var tbId = tb ? this.world.getBlock(tb[0], tb[1], tb[2]) : 0;

      if (typeof this.ui.updateBossBar === 'function') {
        this.ui.updateBossBar(activeBoss);
      }
      if (typeof this.ui.tickToasts === 'function') {
        this.ui.tickToasts(dt);
      }
      if (typeof this.ui.updateStatusEffects === 'function') {
        this.ui.updateStatusEffects(this.player);
      }

      this.ui.updateHUD(dt, {
        fps: this.fps,
        pos: [this.player.x, this.player.y, this.player.z],
        yaw: this.player.yaw,
        pitch: this.player.pitch,
        mode: this.player.gameMode,
        flying: !!this.player.flying,
        gliding: !!this.player.gliding,
        cameraMode: this.player.cameraMode || 0,
        dimension: activeDim,
        health: this.player.health,
        absorptionHp: this.player.absorptionHp || 0,
        hunger: this.player.hunger,
        armor: this._getArmorPoints(),
        xpLevel: this.player.xpLevel || 0,
        xpProgress: this.player.xpProgress || 0,
        bowCharge: bowCharge,
        isBlocking: !!this.player.isBlocking,
        eatingTimer: this.player.eatingTimer || 0,
        ridingBoat: !!this.player.ridingBoat,
        ridingMinecart: !!this.player.ridingMinecart,
        effects: this.player.effects || {},
        portalAlpha: portalAlpha,
        sleepAlpha: sleepAlpha,
        airFraction: this.player.maxAir > 0 ? (this.player.air / this.player.maxAir) : 1,
        underwater: underwater,
        damageFlash: this.player.hurtFlash || 0,
        hotbarSlots: this.player.inventory ? this.player.inventory.slots : [],
        selectedSlot: this.player.inventory ? this.player.inventory.selectedSlot : 0,
        dayTime: this.dayTime,
        dayCount: this.dayCount,
        weather: this.weather,
        biome: biomeId,
        skyLight: skyLight,
        blockLight: blockLight,
        targetBlock: tb,
        targetBlockId: tbId,
        boss: activeBoss,
        activeBoss: activeBoss,
        playerSkin: settings.playerSkin || 'steve',
        entitiesCount: entTotal,
        chunksLoaded: this.world.chunks ? this.world.chunks.size : 0,
        seed: this.world.seed,
        worldName: this.currentWorldMeta ? this.currentWorldMeta.name : 'World'
      });
    }
  };

  // ==================== OPENVOXEL v4 RUNTIME SYSTEMS ====================

  Game.prototype._initV4Systems = function () {
    var self = this;

    // 1. Platform (Accounts, Friends, Gallery, Leaderboards, Mini-Games)
    if (MC.Platform && typeof MC.Platform.init === 'function') {
      try { MC.Platform.init(); } catch (_) {}
    }
    if (MC.Platform && typeof MC.Platform.onAuthChange === 'function') {
      MC.Platform.onAuthChange(function () {
        self._syncLocalCosmetics(false);
      });
    }

    // 2. 3D Proximity Voice Chat
    if (MC.Voice && typeof MC.Voice.init === 'function') {
      try { MC.Voice.init(); } catch (_) {}
    }

    // 3. Background Chunk Mesh Web Worker Pool
    if (MC.MeshWorker && typeof MC.MeshWorker.init === 'function') {
      try { MC.MeshWorker.init(MC.BLOCK_DEFS || MC.BLOCK_DATA || null); } catch (_) {}
    }

    // 4. Graphics Preset sync to Renderer
    if (MC.Graphics && typeof MC.Graphics.getPreset === 'function') {
      this.applyGraphicsPreset(MC.Graphics.getPreset());
    }

    // 5. Skin Studio & Voxel Market Cosmetics Subscriptions
    if (MC.SkinStudio && typeof MC.SkinStudio.onSkinChange === 'function') {
      MC.SkinStudio.onSkinChange(function () {
        self._syncLocalCosmetics(true);
      });
    }
    if (MC.Shop && typeof MC.Shop.subscribe === 'function') {
      MC.Shop.subscribe(function () {
        self._syncLocalCosmetics(true);
      });
    }

    // Initial upload of local custom skin & cosmetics
    this._syncLocalCosmetics(false);
  };

  Game.prototype._preloadSfxOnce = function () {
    if (this._sfxPreloaded) return;
    this._sfxPreloaded = true;
    if (MC.Audio && typeof MC.Audio.preloadSfx === 'function') {
      try { MC.Audio.preloadSfx(); } catch (_) {}
    }
  };

  Game.prototype._applyStartupUrlParams = function () {
    if (!MC.WorldModes || typeof MC.WorldModes.parseUrlParams !== 'function') return;
    var params = null;
    try { params = MC.WorldModes.parseUrlParams(); } catch (_) {}
    if (!params || !params.hasParams) return;

    if (this.ui && typeof this.ui.setCreateWorldParams === 'function') {
      this.ui.setCreateWorldParams({ seed: params.seed, mode: params.mode });
    }
    if (params.bp && MC.Blueprints && typeof MC.Blueprints.deserialize === 'function') {
      try {
        var bp = MC.Blueprints.deserialize(params.bp);
        if (bp && typeof MC.Blueprints.saveUserBlueprint === 'function') {
          MC.Blueprints.saveUserBlueprint(bp);
        }
        this._activeBlueprint = bp;
        if (this.ui) this.ui.showToast('Imported shared blueprint "' + (bp.name || bp.id) + '"!');
      } catch (_) {}
    }
    if (params.room) {
      var self = this;
      if (this.ui) this.ui.showToast('Joining online room ' + params.room + '...');
      setTimeout(function () {
        self.joinOnlineRoom(params.room);
      }, 250);
    }
  };

  Game.prototype._updateWorldChunksWithWorker = function (px, pz, renderDist, budgetMs) {
    if (!this.world) return;
    var self = this;
    var useWorker = !!(MC.MeshWorker && typeof MC.MeshWorker.isAvailable === 'function' && MC.MeshWorker.isAvailable() && typeof MC.MeshWorker.requestMesh === 'function');

    if (useWorker && this.world.chunks && typeof this.world.chunks.forEach === 'function') {
      var pcx = Math.floor(px) >> 4;
      var pcz = Math.floor(pz) >> 4;
      var queued = [];
      this.world.chunks.forEach(function (chunk, key) {
        if (!chunk || !chunk.generated || !chunk.lit) return;
        if (chunk.urgent) {
          // Urgent edits bump generation so any in-flight worker mesh is discarded
          self._chunkMeshGen.set(key, (self._chunkMeshGen.get(key) || 0) + 1);
          return;
        }
        if (chunk.dirty && !self._workerInFlight.has(key)) {
          var dx = chunk.cx - pcx;
          var dz = chunk.cz - pcz;
          if (Math.abs(dx) <= renderDist && Math.abs(dz) <= renderDist) {
            queued.push({ chunk: chunk, key: key, d2: dx * dx + dz * dz });
          }
        }
      });

      if (queued.length > 0) {
        queued.sort(function (a, b) { return a.d2 - b.d2; });
        var maxDispatch = Math.min(queued.length, 4);
        for (var i = 0; i < maxDispatch; i++) {
          (function (item) {
            var ch = item.chunk;
            var key = item.key;
            var gen = (self._chunkMeshGen.get(key) || 0) + 1;
            self._chunkMeshGen.set(key, gen);
            ch.dirty = false;
            self._workerInFlight.set(key, gen);
            var priority = Math.max(0, 100 - item.d2);
            MC.MeshWorker.requestMesh(
              { chunk: ch, world: self.world, smoothLighting: !!self.world.smoothLighting },
              priority
            ).then(function (mesh) {
              if (self._workerInFlight.get(key) === gen) {
                self._workerInFlight.delete(key);
              }
              if (!mesh || !self.world || !self.world.chunks || !self.world.chunks.has(key)) return;
              if (self._chunkMeshGen.get(key) !== gen) return;
              self._handleMeshReady(key, mesh);
            }).catch(function () {
              if (self._workerInFlight.get(key) === gen) {
                self._workerInFlight.delete(key);
              }
              if (ch && self.world && self.world.chunks && self.world.chunks.has(key)) {
                ch.dirty = true;
              }
            });
          })(queued[i]);
        }
      }
    }

    // Standard chunk unloading, urgent sync remesh, generation, lighting & sync fallback
    this.world.updateAround(px, pz, renderDist, budgetMs, this._onMeshReady, this._onChunkUnload);
  };

  Game.prototype._syncLocalCosmetics = function (broadcast) {
    var pixels = null;
    if (MC.SkinStudio && typeof MC.SkinStudio.getActivePixels === 'function') {
      try { pixels = MC.SkinStudio.getActivePixels(); } catch (_) {}
    }
    if (pixels && this.renderer && typeof this.renderer.setPlayerSkinPixels === 'function') {
      try { this.renderer.setPlayerSkinPixels(pixels); } catch (_) {}
    }

    var netCosmetics = null;
    if (MC.Shop && typeof MC.Shop.getEquipped === 'function') {
      try {
        var eq = MC.Shop.getEquipped();
        netCosmetics = eq && eq.netPayload ? eq.netPayload : null;
      } catch (_) {}
    }
    if (this.player && netCosmetics) {
      this.player.cosmetics = netCosmetics;
    }

    if (broadcast) {
      var skinPayload = null;
      if (MC.SkinStudio && typeof MC.SkinStudio.exportCompactJSON === 'function') {
        try { skinPayload = MC.SkinStudio.exportCompactJSON(); } catch (_) {}
      }
      if (MC.Multiplayer && typeof MC.Multiplayer.broadcastCosmetics === 'function') {
        try {
          MC.Multiplayer.broadcastCosmetics(skinPayload || (this.settings && this.settings.playerSkin) || 'steve', netCosmetics || {});
        } catch (_) {}
      }
      if (MC.Platform && typeof MC.Platform.getUser === 'function' && MC.Platform.getUser() && typeof MC.Platform.syncProfile === 'function') {
        try {
          var patch = { cosmetics: netCosmetics || {} };
          if (MC.Shop && typeof MC.Shop.getBalance === 'function') patch.coins = MC.Shop.getBalance();
          MC.Platform.syncProfile(patch);
        } catch (_) {}
      }
    }
  };

  Game.prototype._recordShopEvent = function (type, amount) {
    if (!MC.Shop || typeof MC.Shop.recordEvent !== 'function') return;
    try { MC.Shop.recordEvent(type, amount != null ? amount : 1); } catch (_) {}
  };

  Game.prototype._snapshotAliveMobs = function () {
    if (!this.entities || !Array.isArray(this.entities.mobs)) return null;
    var snap = Object.create(null);
    for (var i = 0; i < this.entities.mobs.length; i++) {
      var m = this.entities.mobs[i];
      if (m && !m.dead && m.hp > 0 && m.id != null) {
        snap[m.id] = m.type || 'mob';
      }
    }
    return snap;
  };

  Game.prototype._handleV4BlockInteract = function () {
    if (!this.player || !this.world || !this.player.targetBlock) return false;
    var tb = this.player.targetBlock;
    var bx = tb[0], by = tb[1], bz = tb[2];
    var bid = typeof this.world.getBlock === 'function' ? this.world.getBlock(bx, by, bz) : 0;
    var B = MC.BLOCKS || {};

    // Bell ring + village alert
    if (bid && bid === B.BELL) {
      this._audioCall('playBellRing');
      if (this.entities) {
        if (typeof this.entities.alertVillage === 'function') {
          this.entities.alertVillage(bx, by, bz, this.world);
        } else if (Array.isArray(this.entities.mobs)) {
          for (var i = 0; i < this.entities.mobs.length; i++) {
            var m = this.entities.mobs[i];
            if (!m || m.dead) continue;
            var d = Math.hypot((m.x || 0) - bx, (m.z || 0) - bz);
            if (d <= 48 && (m.type === 'iron_golem' || m.type === 'villager')) {
              m.alertTimer = 12;
              if (m.type === 'iron_golem') {
                m.goalX = bx + 0.5;
                m.goalZ = bz + 0.5;
              }
            }
          }
        }
        if (typeof this.entities.notifyVibration === 'function') {
          this.entities.notifyVibration(bx + 0.5, by + 0.5, bz + 0.5, 2.0, 'bell');
        }
      }
      if (this.ui && typeof this.ui.showActionbar === 'function') {
        this.ui.showActionbar('The village bell tolls across the settlement!');
      }
      return true;
    }

    // Automation Containers: Hopper, Dispenser, Dropper (when not sneaking with a block)
    if (!this.player.sneaking && bid && (bid === B.HOPPER || bid === B.DISPENSER || bid === B.DROPPER)) {
      var cType = bid === B.HOPPER ? 'hopper' : (bid === B.DISPENSER ? 'dispenser' : 'dropper');
      if (typeof this.world.ensureContainer === 'function') {
        this.world.ensureContainer(bx, by, bz, cType);
      }
      this.openModal('chest', [bx, by, bz]);
      return true;
    }

    return false;
  };

  Game.prototype._isAmethystBlock = function (bid) {
    if (!bid || !MC.BLOCKS) return false;
    var B = MC.BLOCKS;
    return bid === B.AMETHYST_BLOCK || bid === B.BUDDING_AMETHYST || bid === B.AMETHYST_CLUSTER;
  };

  Game.prototype._isSculkBlock = function (bid) {
    if (!bid || !MC.BLOCKS) return false;
    var B = MC.BLOCKS;
    return bid === B.SCULK || bid === B.SCULK_VEIN || bid === B.SCULK_SENSOR || bid === B.SCULK_SHRIEKER;
  };

  Game.prototype._checkNearbySculkTrigger = function (wx, wy, wz, strength, source) {
    if (!this.world || !this.entities || !MC.BLOCKS) return;
    if (this.player && this.player.sneaking && source === 'footstep') return;
    var B = MC.BLOCKS;
    if (typeof this.entities.notifyVibration === 'function') {
      this.entities.notifyVibration(wx, wy, wz, strength, source);
    }
    if (typeof this.world.getBlock !== 'function') return;
    var ix = Math.floor(wx), iy = Math.floor(wy), iz = Math.floor(wz);
    for (var dy = -2; dy <= 2; dy++) {
      for (var dx = -4; dx <= 4; dx++) {
        for (var dz = -4; dz <= 4; dz++) {
          var nb = this.world.getBlock(ix + dx, iy + dy, iz + dz);
          if (nb === B.SCULK_SHRIEKER && typeof this.entities.triggerSculkShrieker === 'function') {
            this.entities.triggerSculkShrieker(ix + dx, iy + dy, iz + dz, this.world, this.audio);
            return;
          }
          if (nb === B.SCULK_SENSOR) {
            this._audioCall('playSculkSensor');
            return;
          }
        }
      }
    }
  };

  Game.prototype._tickV4Gameplay = function (dt, preMineTb, preMineBid, preAliveMobs) {
    var B = MC.BLOCKS || {};

    // 1. Detect completed block break for block_mine VC reward + Amethyst/Sculk audio & vibration
    if (preMineTb && preMineBid > 0 && this.world && typeof this.world.getBlock === 'function') {
      var afterBid = this.world.getBlock(preMineTb[0], preMineTb[1], preMineTb[2]);
      if (afterBid === 0) {
        this._statsCounters.blocksMined++;
        this._recordShopEvent('block_mine', 1);
        if (this._isAmethystBlock(preMineBid)) {
          this._audioCall('playAmethystChime');
        } else if (this._isSculkBlock(preMineBid)) {
          this._audioCall('playSculkStep');
        }
        if (!(this.player && this.player.sneaking)) {
          this._checkNearbySculkTrigger(preMineTb[0] + 0.5, preMineTb[1] + 0.5, preMineTb[2] + 0.5, 1.35, 'block_break');
        }
      }
    }

    // 2. Detect mob kills & boss kills for VC rewards
    if (preAliveMobs && this.entities && Array.isArray(this.entities.mobs)) {
      var curAlive = Object.create(null);
      for (var mi = 0; mi < this.entities.mobs.length; mi++) {
        var mm = this.entities.mobs[mi];
        if (mm && !mm.dead && mm.hp > 0 && mm.id != null) {
          curAlive[mm.id] = true;
        }
      }
      var ids = Object.keys(preAliveMobs);
      for (var ki = 0; ki < ids.length; ki++) {
        var mid = ids[ki];
        if (!curAlive[mid]) {
          var mType = preAliveMobs[mid];
          this._statsCounters.mobsKilled++;
          this._recordShopEvent('mob_kill', 1);
          if (mType === 'ender_dragon' || mType === 'wither' || mType === 'warden') {
            this._statsCounters.bossesKilled++;
            this._recordShopEvent('boss_kill', 1);
          }
        }
      }
    }

    // 3. Detect newly unlocked advancements for VC rewards
    if (MC.Advancements && typeof MC.Advancements.getUnlockedCount === 'function') {
      var curAdv = MC.Advancements.getUnlockedCount();
      if (curAdv > this._lastAdvCount) {
        this._recordShopEvent('advancement', curAdv - this._lastAdvCount);
        this._lastAdvCount = curAdv;
      }
    }

    // 4. Walking on Amethyst / Sculk footsteps
    if (this.player && this.player.onGround && this.world && typeof this.world.getBlock === 'function') {
      var speedH = Math.hypot(this.player.vx || 0, this.player.vz || 0);
      this._stepCheckTimer += dt;
      if (speedH > 0.6 && this._stepCheckTimer >= 0.42) {
        this._stepCheckTimer = 0;
        var fx = Math.floor(this.player.x);
        var fy = Math.floor(this.player.y - 0.15);
        var fz = Math.floor(this.player.z);
        var underId = this.world.getBlock(fx, fy, fz);
        if (this._isAmethystBlock(underId)) {
          this._audioCall('playAmethystChime');
        } else if (this._isSculkBlock(underId)) {
          if (!this.player.sneaking) {
            this._audioCall('playSculkStep');
            this._checkNearbySculkTrigger(this.player.x, this.player.y, this.player.z, this.player.sprinting ? 1.4 : 0.9, 'footstep');
          }
        }
      }
    }

    // 5. Sync Warden / Sculk Darkness effect -> player -> renderer
    if (this.player) {
      var darkTarget = (this.entities && typeof this.entities.playerDarknessTarget === 'number')
        ? this.entities.playerDarknessTarget
        : (typeof this.player.darknessTarget === 'number' ? this.player.darknessTarget : 0);
      this.player.darknessTarget = darkTarget;
      if (typeof this.player.darknessStrength !== 'number' || !isFinite(this.player.darknessStrength)) {
        this.player.darknessStrength = 0;
      }
      var lerpRate = darkTarget > this.player.darknessStrength ? 3.5 : 1.4;
      this.player.darknessStrength += (darkTarget - this.player.darknessStrength) * Math.min(1, dt * lerpRate);
      if (this.player.darknessStrength < 0.005) this.player.darknessStrength = 0;
      if (this.renderer && typeof this.renderer.setDarknessStrength === 'function') {
        this.renderer.setDarknessStrength(this.player.darknessStrength);
      }
    }

    // 6. Live Blueprint Hologram Preview
    if (this.renderer && typeof this.renderer.setBlueprintPreview === 'function') {
      if (this._activeBlueprint && this.player) {
        var anchor = this._getBlueprintAnchor();
        var rotated = (MC.Blueprints && typeof MC.Blueprints.rotate === 'function')
          ? MC.Blueprints.rotate(this._activeBlueprint, this._bpRotation)
          : this._activeBlueprint;
        var previewBlocks = this._resolveBlueprintPreviewBlocks(rotated);
        this.renderer.setBlueprintPreview(previewBlocks, anchor.x, anchor.y, anchor.z);
      } else {
        this.renderer.setBlueprintPreview(null, 0, 0, 0);
      }
    }

    // 7. 3D Proximity Voice Spatial Update + Room HUD refresh
    if (MC.Voice && typeof MC.Voice.isEnabled === 'function' && MC.Voice.isEnabled() && this.player) {
      var activeDimV = (this.world && this.world.dimension) || 'overworld';
      var eyeV = typeof this.player.getEyePosition === 'function'
        ? this.player.getEyePosition()
        : [this.player.x, this.player.y + 1.62, this.player.z];
      var rpList = (MC.Multiplayer && typeof MC.Multiplayer.getRemotePlayers === 'function')
        ? MC.Multiplayer.getRemotePlayers(activeDimV)
        : [];
      var peersMap = new Map();
      if (Array.isArray(rpList)) {
        for (var vi = 0; vi < rpList.length; vi++) {
          var vp = rpList[vi];
          if (vp && (vp.peerId || vp.id)) {
            peersMap.set(vp.peerId || vp.id, { x: vp.x, y: vp.y, z: vp.z, dimension: vp.dimension || activeDimV });
          }
        }
      }
      if (typeof MC.Voice.updateSpatial === 'function') {
        MC.Voice.updateSpatial(
          { x: eyeV[0], y: eyeV[1], z: eyeV[2], dimension: activeDimV },
          this.player.yaw || 0,
          this.player.pitch || 0,
          peersMap,
          activeDimV
        );
      }
    }

    this._v4RoomHudAccum += dt;
    if (this._v4RoomHudAccum >= 0.4) {
      this._v4RoomHudAccum = 0;
      if (this.ui && typeof this.ui.updateRoomHud === 'function' && MC.Multiplayer && typeof MC.Multiplayer.getStatus === 'function') {
        var mpSt = MC.Multiplayer.getStatus();
        var vSt = (MC.Voice && typeof MC.Voice.getState === 'function') ? MC.Voice.getState() : null;
        this.ui.updateRoomHud(mpSt, vSt);
      }
    }

    // 8. Tick active Mini-Game match (Spleef / Build Battle / Skywars)
    if (MC.Platform && MC.Platform.MiniGames && typeof MC.Platform.MiniGames.getActiveMatch === 'function') {
      var activeMatch = MC.Platform.MiniGames.getActiveMatch();
      if (activeMatch && this.player) {
        var localId = this._getLocalPlayerName();
        var positions = [{ id: localId, name: localId, x: this.player.x, y: this.player.y, z: this.player.z }];
        if (MC.Multiplayer && typeof MC.Multiplayer.getRemotePlayers === 'function') {
          var rps = MC.Multiplayer.getRemotePlayers(this.world ? this.world.dimension : 'overworld') || [];
          for (var gi = 0; gi < rps.length; gi++) {
            if (rps[gi]) {
              positions.push({ id: rps[gi].peerId || rps[gi].name, name: rps[gi].name || 'Player', x: rps[gi].x, y: rps[gi].y, z: rps[gi].z });
            }
          }
        }
        var mgStatus = MC.Platform.MiniGames.tick(dt, positions);
        if (this.ui && typeof this.ui.updateMinigameHud === 'function') {
          this.ui.updateMinigameHud(mgStatus);
        }
        if (mgStatus && (mgStatus.phase === 'ended' || mgStatus.finished)) {
          var matchKey = String(activeMatch.id || mgStatus.mode || 'match');
          if (this._minigameRewardedId !== matchKey) {
            this._minigameRewardedId = matchKey;
            if (!mgStatus.winner || mgStatus.winner === localId) {
              this._recordShopEvent('minigame_win', 1);
              if (this.ui) this.ui.showToast('Mini-game complete! +VC Coins awarded!');
            }
            if (MC.Multiplayer && typeof MC.Multiplayer.broadcastMinigame === 'function') {
              MC.Multiplayer.broadcastMinigame('finish', { mode: mgStatus.mode, winner: mgStatus.winner || localId });
            }
            this._minigameBannerClearTimer = 6.0;
          }
        }
      } else if (this._minigameBannerClearTimer > 0) {
        this._minigameBannerClearTimer -= dt;
        if (this._minigameBannerClearTimer <= 0 && this.ui && typeof this.ui.updateMinigameHud === 'function') {
          this.ui.updateMinigameHud(null);
        }
      }
    }

    // 9. Periodic Platform Stats & Heartbeat sync (every 25s when signed in)
    this._platformSyncTimer += dt;
    if (this._platformSyncTimer >= 25) {
      this._platformSyncTimer = 0;
      if (MC.Platform && typeof MC.Platform.getUser === 'function' && MC.Platform.getUser()) {
        if (typeof MC.Platform.submitStats === 'function') {
          try { MC.Platform.submitStats(Object.assign({}, this._statsCounters)); } catch (_) {}
        }
        if (typeof MC.Platform.heartbeat === 'function') {
          var mpNow = (MC.Multiplayer && typeof MC.Multiplayer.getStatus === 'function') ? MC.Multiplayer.getStatus() : null;
          var rCode = (mpNow && mpNow.connected) ? (mpNow.roomCode || mpNow.room || '') : '';
          try { MC.Platform.heartbeat(rCode); } catch (_) {}
        }
      }
    }
  };

  Game.prototype._getLocalPlayerName = function () {
    if (MC.Platform && typeof MC.Platform.getUser === 'function') {
      var u = MC.Platform.getUser();
      if (u && u.username) return u.username;
    }
    if (MC.Multiplayer && typeof MC.Multiplayer.getStatus === 'function') {
      var st = MC.Multiplayer.getStatus();
      if (st && st.playerName) return st.playerName;
    }
    return 'Player';
  };

  Game.prototype.applyGraphicsPreset = function (presetName) {
    var norm = presetName || 'medium';
    if (MC.Graphics && typeof MC.Graphics.setPreset === 'function') {
      MC.Graphics.setPreset(norm);
      norm = MC.Graphics.getPreset();
    }
    if (this.renderer && typeof this.renderer.applyGraphicsPreset === 'function') {
      try { this.renderer.applyGraphicsPreset(norm); } catch (_) {}
    }
    var cfg = (MC.Graphics && typeof MC.Graphics.getConfig === 'function') ? MC.Graphics.getConfig(norm) : null;
    if (cfg) {
      this._applySettings({
        renderDist: typeof cfg.renderDist === 'number' ? cfg.renderDist : this.settings.renderDist,
        clouds: typeof cfg.clouds === 'boolean' ? cfg.clouds : this.settings.clouds,
        smoothLighting: typeof cfg.smoothLighting === 'boolean' ? cfg.smoothLighting : this.settings.smoothLighting,
        particles: typeof cfg.particles === 'boolean' ? cfg.particles : this.settings.particles
      }, true);
    }
    if (this.ui) {
      this.ui.graphicsPreset = norm;
      if (typeof this.ui._syncGraphicsPresetUI === 'function') this.ui._syncGraphicsPresetUI();
    }
  };

  Game.prototype.setWorldMode = function (mode) {
    var norm = (MC.WorldModes && typeof MC.WorldModes.normalizeMode === 'function')
      ? MC.WorldModes.normalizeMode(mode)
      : String(mode || 'default').toLowerCase();
    if (this.world) {
      if (typeof this.world.setWorldMode === 'function') {
        this.world.setWorldMode(norm);
      } else {
        this.world.worldMode = norm;
      }
    }
    if (this.currentWorldMeta) this.currentWorldMeta.worldMode = norm;
    if (this.ui) {
      this.ui.worldMode = norm;
      if (typeof this.ui._syncWorldModePills === 'function') this.ui._syncWorldModePills();
    }
    return norm;
  };

  Game.prototype.openOnlineHub = function (tab) {
    this._clearInputs();
    this._releasePointerLock();
    if (this.ui && typeof this.ui.openOnlineHub === 'function') {
      this.ui.openOnlineHub(tab || 'play');
    }
  };

  Game.prototype.openSkinStudio = function () {
    this._clearInputs();
    this._releasePointerLock();
    if (this.ui && typeof this.ui.openSkinStudio === 'function') {
      this.ui.openSkinStudio();
    }
  };

  Game.prototype.openShop = function (tab) {
    this._clearInputs();
    this._releasePointerLock();
    if (this.ui && typeof this.ui.openShop === 'function') {
      this.ui.openShop(tab || 'featured');
    }
  };

  Game.prototype.openBlueprintsPanel = function () {
    if (this.isPreview) return;
    this._clearInputs();
    this._releasePointerLock();
    if (this.ui && typeof this.ui.openBlueprintsPanel === 'function') {
      this.ui.openBlueprintsPanel();
    }
  };

  Game.prototype.openEmoteWheel = function () {
    if (this.isPreview) return;
    this._clearInputs();
    this._releasePointerLock();
    if (this.ui && typeof this.ui.openEmoteWheel === 'function') {
      this.ui.openEmoteWheel();
    }
  };

  Game.prototype.triggerEmote = function (emoteId, spec) {
    if (!emoteId) return;
    if (this.player) {
      if (typeof this.player.triggerEmote === 'function') {
        this.player.triggerEmote(emoteId);
      } else {
        this.player.activeEmote = { id: emoteId, timer: 2.8, startedAt: this.timeSec };
      }
    }
    if (MC.Multiplayer && typeof MC.Multiplayer.broadcastEmote === 'function') {
      try { MC.Multiplayer.broadcastEmote(emoteId); } catch (_) {}
    }
    var label = (spec && spec.name) || String(emoteId).replace(/^emote_/, '');
    if (this.ui && typeof this.ui.showActionbar === 'function') {
      this.ui.showActionbar('* ' + this._getLocalPlayerName() + ' used ' + label + '!');
    }
  };

  Game.prototype.hostOnlineRoom = function (opts) {
    var self = this;
    var o = opts && typeof opts === 'object' ? opts : {};
    var ensureWorld = this.isPreview
      ? this.startQuickWorld(o.worldMode === 'build_battle' ? 'creative' : 'survival')
      : Promise.resolve();

    return ensureWorld.then(function () {
      if (!MC.Multiplayer || typeof MC.Multiplayer.hostOnlineRoom !== 'function') {
        if (self.ui) self.ui.showToast('Online multiplayer module unavailable.');
        return null;
      }
      var hostOpts = {
        playerName: self._getLocalPlayerName(),
        worldName: o.worldName || (self.currentWorldMeta ? self.currentWorldMeta.name : 'OpenVoxel Room'),
        worldMode: o.worldMode || (self.world && self.world.worldMode) || 'default',
        isPublic: o.isPublic !== false,
        skin: (self.settings && self.settings.playerSkin) || 'steve'
      };
      return Promise.resolve(MC.Multiplayer.hostOnlineRoom(hostOpts, function () {
        return self.getMultiplayerWorldState();
      })).then(function (res) {
        if (res && (res.ok || res.code || res.roomCode)) {
          var code = res.code || res.roomCode || (MC.Multiplayer.getStatus && MC.Multiplayer.getStatus().roomCode) || 'ROOM';
          self._recordShopEvent('online_room', 1);
          self._syncLocalCosmetics(true);
          if (self.ui) {
            self.ui.showToast('Hosting Online Room ' + code + '!');
            if (typeof self.ui.updateRoomHud === 'function' && typeof MC.Multiplayer.getStatus === 'function') {
              self.ui.updateRoomHud(MC.Multiplayer.getStatus());
            }
          }
          if (o.worldMode === 'spleef' || o.worldMode === 'build_battle' || o.worldMode === 'skywars') {
            self.startMiniGame(o.worldMode);
          }
        } else if (self.ui) {
          self.ui.showToast((res && res.error) || 'Could not host online room.');
        }
        return res;
      }).catch(function (err) {
        if (self.ui) self.ui.showToast('Host room failed: ' + (err && err.message ? err.message : 'offline'));
        return null;
      });
    });
  };

  Game.prototype.joinOnlineRoom = function (code, roomInfo) {
    var self = this;
    var cleanCode = String(code || '').trim().toUpperCase();
    if (!cleanCode) return Promise.resolve(null);
    if (!MC.Multiplayer || typeof MC.Multiplayer.joinOnlineRoom !== 'function') {
      if (this.ui) this.ui.showToast('Online multiplayer module unavailable.');
      return Promise.resolve(null);
    }
    var ensureWorld = this.isPreview ? this.startQuickWorld('survival') : Promise.resolve();
    return ensureWorld.then(function () {
      return Promise.resolve(MC.Multiplayer.joinOnlineRoom(cleanCode, {
        playerName: self._getLocalPlayerName(),
        skin: (self.settings && self.settings.playerSkin) || 'steve'
      })).then(function (res) {
        if (res && (res.ok || res.connected || res.code)) {
          self._recordShopEvent('online_room', 1);
          self._syncLocalCosmetics(true);
          if (self.ui) {
            self.ui.showToast('Joined Online Room ' + cleanCode + '!');
            if (typeof self.ui.updateRoomHud === 'function' && typeof MC.Multiplayer.getStatus === 'function') {
              self.ui.updateRoomHud(MC.Multiplayer.getStatus());
            }
          }
        } else if (self.ui) {
          self.ui.showToast((res && res.error) || ('Could not join room ' + cleanCode));
        }
        return res;
      }).catch(function (err) {
        if (self.ui) self.ui.showToast('Join failed: ' + (err && err.message ? err.message : 'offline'));
        return null;
      });
    });
  };

  Game.prototype.leaveOnlineRoom = function () {
    if (MC.Voice && typeof MC.Voice.disable === 'function') {
      try { MC.Voice.disable(); } catch (_) {}
    }
    if (MC.Multiplayer) {
      if (typeof MC.Multiplayer.leaveRoom === 'function') {
        try { MC.Multiplayer.leaveRoom(); } catch (_) {}
      } else if (typeof MC.Multiplayer.disconnect === 'function') {
        try { MC.Multiplayer.disconnect(); } catch (_) {}
      }
    }
    if (this.ui) {
      if (typeof this.ui.updateRoomHud === 'function') this.ui.updateRoomHud(null);
      this.ui.showToast('Left multiplayer room.');
    }
  };

  Game.prototype.toggleVoiceChat = function (forceEnable) {
    var self = this;
    if (!MC.Voice) {
      if (this.ui) this.ui.showToast('Voice chat module unavailable.');
      return;
    }
    var st = typeof MC.Voice.getState === 'function' ? MC.Voice.getState() : null;
    if (forceEnable === true || !st || !st.enabled) {
      if (typeof MC.Voice.enable === 'function') {
        Promise.resolve(MC.Voice.enable({ mode: 'ptt' })).then(function (r) {
          if (self.ui) {
            self.ui.showToast(r && r.ok === false ? (r.error || 'Microphone unavailable.') : 'Voice Chat ON (Hold V to talk, M to mute)');
          }
        }).catch(function () {
          if (self.ui) self.ui.showToast('Microphone permission denied or unavailable.');
        });
      }
    } else if (typeof MC.Voice.toggleMute === 'function') {
      MC.Voice.toggleMute();
      var nextSt = typeof MC.Voice.getState === 'function' ? MC.Voice.getState() : null;
      if (this.ui) this.ui.showToast('Voice Mic: ' + (nextSt && nextSt.muted ? 'Muted' : 'Unmuted'));
    }
  };

  // --- Blueprints Studio Runtime ---

  Game.prototype._getBlueprintAnchor = function () {
    if (this.player && this.player.targetBlock) {
      var tb = this.player.targetBlock;
      return { x: tb[0], y: tb[1] + 1, z: tb[2] };
    }
    var px = this.player ? this.player.x : 0;
    var py = this.player ? this.player.y : 64;
    var pz = this.player ? this.player.z : 0;
    var yaw = this.player ? (this.player.yaw || 0) : 0;
    return {
      x: Math.floor(px + Math.sin(yaw) * 6),
      y: Math.floor(py),
      z: Math.floor(pz - Math.cos(yaw) * 6)
    };
  };

  Game.prototype._resolveBlueprintPreviewBlocks = function (bp) {
    if (!bp || !Array.isArray(bp.blocks)) return null;
    var palette = Array.isArray(bp.palette) ? bp.palette : [];
    var B = MC.BLOCKS || {};
    var out = [];
    for (var i = 0; i < bp.blocks.length; i++) {
      var entry = bp.blocks[i];
      if (!entry) continue;
      var bx = Array.isArray(entry) ? entry[0] : entry.x;
      var by = Array.isArray(entry) ? entry[1] : entry.y;
      var bz = Array.isArray(entry) ? entry[2] : entry.z;
      var pIdx = Array.isArray(entry) ? entry[3] : entry.p;
      var meta = Array.isArray(entry) ? (entry[4] || 0) : (entry.meta || 0);
      var bName = typeof pIdx === 'number' ? palette[pIdx] : pIdx;
      var bid = (typeof bName === 'number') ? bName : (B[String(bName || '').toUpperCase()] || B.STONE || 1);
      if (bid > 0) out.push({ x: bx, y: by, z: bz, id: bid, meta: meta });
    }
    return out;
  };

  Game.prototype.selectBlueprint = function (bp) {
    this._activeBlueprint = bp || null;
    this._bpRotation = 0;
    if (this.ui && bp) {
      this.ui.showToast('Previewing "' + (bp.name || bp.id) + '" — R: Rotate, Right-Click/Enter: Paste, Esc: Cancel');
    }
  };

  Game.prototype.rotateActiveBlueprint = function () {
    this._bpRotation = (this._bpRotation + 1) % 4;
    if (this.ui) this.ui.showToast('Blueprint rotated to ' + (this._bpRotation * 90) + '\u00B0');
  };

  Game.prototype.pasteActiveBlueprint = function () {
    if (!this._activeBlueprint || !this.world || !MC.Blueprints || typeof MC.Blueprints.paste !== 'function') return false;
    var anchor = this._getBlueprintAnchor();
    var res = MC.Blueprints.paste(this.world, this._activeBlueprint, anchor.x, anchor.y, anchor.z, this._bpRotation);
    var snap = (res && res.undoSnapshot) ? res.undoSnapshot : res;
    if (snap) {
      this._bpUndoStack.push(snap);
      if (this._bpUndoStack.length > 20) this._bpUndoStack.shift();
    }
    this._audioCall('playPlace');
    if (this.ui) {
      this.ui.showToast('Pasted "' + (this._activeBlueprint.name || 'Blueprint') + '" at ' + anchor.x + ', ' + anchor.y + ', ' + anchor.z + ' (Ctrl+Z to undo)');
    }
    this._activeBlueprint = null;
    if (this.renderer && typeof this.renderer.setBlueprintPreview === 'function') {
      this.renderer.setBlueprintPreview(null, 0, 0, 0);
    }
    return true;
  };

  Game.prototype.undoBlueprint = function () {
    if (!this.world || !MC.Blueprints || typeof MC.Blueprints.undo !== 'function') return false;
    if (!this._bpUndoStack || this._bpUndoStack.length === 0) return false;
    var snap = this._bpUndoStack.pop();
    MC.Blueprints.undo(this.world, snap);
    this._audioCall('playBreak');
    if (this.ui) this.ui.showToast('Undid last blueprint paste.');
    return true;
  };

  Game.prototype.setBlueprintCapturePos = function (which) {
    if (!this.player) return;
    var p = [Math.floor(this.player.x), Math.floor(this.player.y), Math.floor(this.player.z)];
    if (which === 1) this._bpPos1 = p;
    else this._bpPos2 = p;
    if (this.ui) this.ui.showToast('Blueprint Pos ' + which + ' set to ' + p.join(', '));
  };

  Game.prototype.captureBlueprint = function (name) {
    if (!this.world || !MC.Blueprints || typeof MC.Blueprints.capture !== 'function') return null;
    if (!this._bpPos1 || !this._bpPos2) {
      if (this.ui) this.ui.showToast('Set Pos 1 and Pos 2 first!');
      return null;
    }
    try {
      var bp = MC.Blueprints.capture(
        this.world,
        this._bpPos1[0], this._bpPos1[1], this._bpPos1[2],
        this._bpPos2[0], this._bpPos2[1], this._bpPos2[2],
        name || 'Captured Build',
        this._getLocalPlayerName()
      );
      if (typeof MC.Blueprints.saveUserBlueprint === 'function') {
        MC.Blueprints.saveUserBlueprint(bp);
      }
      this._activeBlueprint = bp;
      if (this.ui) this.ui.showToast('Captured "' + bp.name + '" (' + (bp.blocks ? bp.blocks.length : 0) + ' blocks)!');
      return bp;
    } catch (err) {
      if (this.ui) this.ui.showToast('Capture failed: ' + (err && err.message ? err.message : 'invalid region'));
      return null;
    }
  };

  Game.prototype.publishBlueprintToGallery = function (bp) {
    var self = this;
    if (!bp || !MC.Blueprints || !MC.Platform || typeof MC.Platform.publishToGallery !== 'function') {
      if (this.ui) this.ui.showToast('Sign in via Online Hub to publish blueprints.');
      return;
    }
    MC.Platform.publishToGallery({
      kind: 'blueprint',
      title: bp.name || bp.id,
      description: bp.description || '',
      data: MC.Blueprints.serialize(bp)
    }).then(function (r) {
      if (r && r.ok) {
        self._recordShopEvent('blueprint_publish', 1);
        if (self.ui) self.ui.showToast('Published "' + bp.name + '" to Community Gallery! +VC Coins!');
      } else if (self.ui) {
        self.ui.showToast((r && r.error) || 'Sign in via Online Hub to publish.');
      }
    });
  };

  Game.prototype.publishSkinToGallery = function (payload) {
    var self = this;
    if (!payload || !MC.Platform || typeof MC.Platform.publishToGallery !== 'function') {
      if (this.ui) this.ui.showToast('Sign in via Online Hub to publish skins.');
      return;
    }
    MC.Platform.publishToGallery({
      kind: 'skin',
      title: payload.name || 'Custom Skin',
      data: payload.compactJSON,
      thumbnail: payload.pngDataUrl
    }).then(function (r) {
      if (r && r.ok) {
        if (self.ui) self.ui.showToast('Published skin "' + (payload.name || 'Custom Skin') + '" to Gallery!');
      } else if (self.ui) {
        self.ui.showToast((r && r.error) || 'Sign in via Online Hub to publish skins.');
      }
    });
  };

  Game.prototype.importGallerySkin = function (item) {
    if (!item || !item.data || !MC.SkinStudio || typeof MC.SkinStudio.importCompactJSON !== 'function') return;
    try {
      var res = MC.SkinStudio.importCompactJSON(item.data);
      var px = (res && res.pixels) ? res.pixels : res;
      if (px && typeof MC.SkinStudio.setSkin === 'function') {
        MC.SkinStudio.setSkin({ pixels: px, name: item.title || 'Gallery Skin' });
      }
      this._syncLocalCosmetics(true);
      if (this.ui) this.ui.showToast('Equipped gallery skin "' + (item.title || 'Skin') + '"!');
    } catch (_) {
      if (this.ui) this.ui.showToast('Could not import skin.');
    }
  };

  Game.prototype.importGalleryBlueprint = function (item) {
    if (!item || !item.data || !MC.Blueprints || typeof MC.Blueprints.deserialize !== 'function') return;
    try {
      var bp = MC.Blueprints.deserialize(typeof item.data === 'string' ? item.data : JSON.stringify(item.data));
      if (typeof MC.Blueprints.saveUserBlueprint === 'function') MC.Blueprints.saveUserBlueprint(bp);
      this.selectBlueprint(bp);
      if (this.ui) this.ui.showToast('Imported blueprint "' + (bp.name || item.title || 'Blueprint') + '"!');
    } catch (_) {
      if (this.ui) this.ui.showToast('Could not import blueprint.');
    }
  };

  Game.prototype.useShopBlueprint = function (bpItem) {
    if (!bpItem || !MC.Blueprints) return;
    var bp = null;
    if (bpItem.blueprintId && typeof MC.Blueprints.getById === 'function') {
      bp = MC.Blueprints.getById(bpItem.blueprintId);
    }
    if (!bp && typeof MC.Blueprints.getAll === 'function') {
      var all = MC.Blueprints.getAll();
      if (all && all.length > 0) bp = all[0];
    }
    if (bp) {
      this.selectBlueprint(bp);
    } else if (this.ui) {
      this.ui.showToast('Unlocked "' + (bpItem.name || 'Blueprint') + '" in Blueprint Library (B)!');
    }
  };

  Game.prototype.startMiniGame = function (modeId) {
    var self = this;
    var mode = String(modeId || 'spleef').toLowerCase();
    if (!MC.Platform || !MC.Platform.MiniGames) {
      if (this.ui) this.ui.showToast('Mini-Games engine unavailable.');
      return Promise.resolve(null);
    }
    var ensureWorld = this.isPreview
      ? this.startQuickWorld(mode === 'build_battle' ? 'creative' : 'survival', undefined, mode === 'build_battle' ? 'superflat' : 'default')
      : Promise.resolve();

    return ensureWorld.then(function () {
      if (!self.world || !self.player) return null;
      var ox = Math.floor(self.player.x / 16) * 16;
      var oy = 86;
      var oz = Math.floor(self.player.z / 16) * 16;
      var match = null;
      var localName = self._getLocalPlayerName();

      if (mode === 'spleef' && typeof MC.Platform.MiniGames.buildSpleefArena === 'function') {
        match = MC.Platform.MiniGames.buildSpleefArena(self.world, ox, oy, oz, { players: [localName] });
        if (self.player.inventory && MC.ITEMS && MC.ITEMS.DIAMOND_SHOVEL) {
          self.player.inventory.setSlot(0, { id: MC.ITEMS.DIAMOND_SHOVEL, count: 1, enchants: { efficiency: 3 } });
          self.player.inventory.setSelectedSlot(0);
        }
        self.setGameMode('survival');
      } else if (mode === 'build_battle' && typeof MC.Platform.MiniGames.startBuildBattle === 'function') {
        match = MC.Platform.MiniGames.startBuildBattle(self.world, ox, oy, oz, [localName], {});
        self.setGameMode('creative');
      } else if (mode === 'skywars' && typeof MC.Platform.MiniGames.buildSkywarsArena === 'function') {
        match = MC.Platform.MiniGames.buildSkywarsArena(self.world, ox, oy, oz, 4, { players: [localName] });
        self.setGameMode('survival');
      } else {
        if (self.ui) self.ui.showToast('Started Survival session!');
        return null;
      }

      self._minigameRewardedId = null;
      var spawn = (match && match.spawns && match.spawns[0])
        ? match.spawns[0]
        : (match && match.spawn ? match.spawn : { x: ox + 0.5, y: oy + 2, z: oz + 0.5 });
      self.teleport(spawn.x, spawn.y, spawn.z);

      if (MC.Multiplayer && typeof MC.Multiplayer.broadcastMinigame === 'function') {
        MC.Multiplayer.broadcastMinigame('start', { mode: mode, origin: [ox, oy, oz] });
      }
      if (self.ui) {
        self.ui.showToast('Started ' + mode.replace(/_/g, ' ').toUpperCase() + ' Mini-Game!');
        if (typeof self.ui.updateMinigameHud === 'function' && match && typeof match.getStatus === 'function') {
          self.ui.updateMinigameHud(match.getStatus());
        }
      }
      return match;
    });
  };

  // ==================== AUTOMATED TESTING & DEBUG HOOKS ====================
  Game.prototype.getStats = function () {
    var pos = this.player ? [this.player.x, this.player.y, this.player.z] : [this.previewCenter.x, this.previewCenter.y, this.previewCenter.z];
    var bx = Math.floor(pos[0]), by = Math.floor(pos[1]), bz = Math.floor(pos[2]);
    var biomeId = (this.world && this.world.getBiome) ? this.world.getBiome(bx, bz) : 2;
    var entStats = (this.entities && this.entities.getStats) ? this.entities.getStats() : null;

    return {
      fps: Math.round(this.fps),
      screen: this.ui ? this.ui.screen : 'unknown',
      isPreview: this.isPreview,
      activeModal: this.ui ? this.ui.activeModal : null,
      f3Visible: this.ui ? this.ui.f3Visible : false,
      mode: this.player ? this.player.gameMode : 'preview',
      dimension: (this.world && this.world.dimension) ? this.world.dimension : 'overworld',
      seed: this.world ? this.world.seed : null,
      worldName: this.currentWorldMeta ? this.currentWorldMeta.name : 'Preview',
      dayTime: this.dayTime,
      dayCount: this.dayCount,
      weather: this.weather,
      pos: pos,
      yaw: this.player ? this.player.yaw : 0,
      pitch: this.player ? this.player.pitch : 0,
      cameraMode: this.player ? (this.player.cameraMode || 0) : 0,
      biome: (MC.BIOME_NAMES && MC.BIOME_NAMES[biomeId]) || biomeId,
      skyLight: (this.world && this.world.getSkyLight) ? this.world.getSkyLight(bx, by + 1, bz) : 15,
      blockLight: (this.world && this.world.getBlockLight) ? this.world.getBlockLight(bx, by + 1, bz) : 0,
      health: this.player ? this.player.health : 20,
      hunger: this.player ? this.player.hunger : 20,
      armor: this._getArmorPoints(),
      xpLevel: this.player ? (this.player.xpLevel || 0) : 0,
      xpProgress: this.player ? (this.player.xpProgress || 0) : 0,
      air: this.player ? this.player.air : 20,
      dead: this.player ? !!this.player.dead : false,
      boss: (this.entities && typeof this.entities.getActiveBoss === 'function') ? this.entities.getActiveBoss() : null,
      dragonDefeated: !!(this.world && this.world.dragonDefeated),
      settings: this._getSettings(),
      chunksLoaded: (this.world && this.world.chunks) ? this.world.chunks.size : 0,
      entitiesCount: entStats ? entStats.mobs : 0,
      entityStats: entStats,
      targetBlock: this.player ? this.player.targetBlock : null
    };
  };

  Game.prototype._exposeDebugAPI = function () {
    var self = this;
    var debug = {
      startQuickWorld: function (mode, seed, worldMode) { return self.startQuickWorld(mode, seed, worldMode); },
      teleport: function (x, y, z) { return self.teleport(x, y, z); },
      setDayTime: function (t) { return self.setDayTime(t); },
      setWeather: function (w) { return self.setWeather(w); },
      spawnMob: function (type) { return self.spawnMob(type); },
      openModal: function (name, blockPos, extra) { return self.openModal(name, blockPos, extra); },
      openEnchanting: function (wx, wy, wz, power) { return self.openEnchanting(wx, wy, wz, power); },
      openTrading: function (villager) { return self.openTrading(villager); },
      openAnvil: function () { return self.openAnvil(); },
      openBrewingStand: function (wx, wy, wz) { return self.openBrewingStand(wx, wy, wz); },
      openEnderChest: function () { return self.openEnderChest(); },
      openSignEditor: function (wx, wy, wz) { return self.openSignEditor(wx, wy, wz); },
      openAdvancements: function () { return self.openAdvancements(); },
      openMultiplayer: function () { return self.openMultiplayer(); },
      openOnlineHub: function (tab) { return self.openOnlineHub(tab); },
      openSkinStudio: function () { return self.openSkinStudio(); },
      openShop: function (tab) { return self.openShop(tab); },
      openBlueprintsPanel: function () { return self.openBlueprintsPanel(); },
      openEmoteWheel: function () { return self.openEmoteWheel(); },
      startMiniGame: function (mode) { return self.startMiniGame(mode); },
      setWorldMode: function (mode) { return self.setWorldMode(mode); },
      applyGraphicsPreset: function (preset) { return self.applyGraphicsPreset(preset); },
      triggerEmote: function (id) { return self.triggerEmote(id); },
      cycleCameraMode: function () { return self.cycleCameraMode(); },
      setCameraMode: function (mode) { return self.setCameraMode(mode); },
      execCommand: function (cmd) { return self.execCommand(cmd); },
      setDimension: function (dim) { return self.setDimension(dim); },
      buildPortal: function () { return self.buildPortal(); },
      buildEndPortal: function () { return self.buildEndPortal(); },
      giveArmor: function (tier) { return self.giveArmor(tier); },
      addXP: function (n) { return self.addXP(n); },
      applySettings: function (s) { return self._applySettings(s, true); },
      saveCurrentWorld: function (notify) { return self.saveCurrentWorld(notify); },
      getStats: function () { return self.getStats(); }
    };

    Object.defineProperties(debug, {
      player:   { enumerable: true, get: function () { return self.player; } },
      world:    { enumerable: true, get: function () { return self.world; } },
      renderer: { enumerable: true, get: function () { return self.renderer; } },
      entities: { enumerable: true, get: function () { return self.entities; } },
      ui:       { enumerable: true, get: function () { return self.ui; } },
      audio:    { enumerable: true, get: function () { return self.audio; } },
      storage:  { enumerable: true, get: function () { return self.storage; } },
      advancements: { enumerable: true, get: function () { return MC.Advancements || null; } },
      multiplayer:  { enumerable: true, get: function () { return MC.Multiplayer || null; } },
      settings: { enumerable: true, get: function () { return self._getSettings(); } },
      game:     { enumerable: true, get: function () { return self; } }
    });

    window.__MC_DEBUG__ = debug;
    window.__MC_GAME__ = debug;
  };

  MC.Game = Game;

  // Auto-bootstrap once DOM is ready
  function boot() {
    if (MC.gameInstance) return;
    MC.gameInstance = new Game();
    MC.gameInstance.init();
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', boot);
    } else {
      boot();
    }
  }
})(window.MC = window.MC || {});
