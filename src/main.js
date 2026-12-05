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
    this._statsFlushed = {
      blocksMined: 0,
      mobsKilled: 0,
      bossesKilled: 0
    };
    this._meshQueueBuf = [];
    this._cachedSettings = null;
    this._lastPointerLockMs = 0;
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
    this._lastWKeyMs = 0;
    this._wSprintLatch = false;
    this._titleMusicStarted = false;

    this.gamerules = {
      keepInventory: false,
      doDaylightCycle: true,
      doWeatherCycle: true,
      doMobSpawning: true
    };
    this.difficulty = 'normal';

    // High-FPS frame pacing, telemetry & chunk upload budgeting (MC.PerfHighFPS)
    this.perfSettings = (MC.PerfHighFPS && typeof MC.PerfHighFPS.loadSettings === 'function')
      ? MC.PerfHighFPS.loadSettings()
      : { maxFps: 0, renderScale: 'auto', frustumCulling: true, showFpsCounter: true };
    this.framePacer = (MC.PerfHighFPS && typeof MC.PerfHighFPS.FramePacer === 'function')
      ? new MC.PerfHighFPS.FramePacer({ maxFps: this.perfSettings.maxFps })
      : null;
    this.telemetry = (MC.PerfHighFPS && typeof MC.PerfHighFPS.FrameTelemetry === 'function')
      ? new MC.PerfHighFPS.FrameTelemetry(120)
      : null;
    this.chunkBudgeter = (MC.PerfHighFPS && typeof MC.PerfHighFPS.ChunkBudgeter === 'function')
      ? new MC.PerfHighFPS.ChunkBudgeter()
      : null;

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
      onRequestWorldList: function () { return self.refreshWorldList(); },
      onSyncWorldToCloud: function () { return self.syncWorldsToCloud(); },
      onResume: function () { self.resumeGame(); },
      onSaveWorld: function () { self.saveCurrentWorld(true); },
      onQuitToTitle: function () { self.quitToTitle(); },
      onRespawn: function () { self.respawnPlayer(); },
      onSelectSlot: function (idx) { self.selectHotbarSlot(idx); },
      onChatSubmit: function (text) {
        return self.execCommand(text);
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
        if (MC.Advancements && typeof MC.Advancements.emit === 'function') {
          MC.Advancements.emit('enchant_item');
          MC.Advancements.emit('item_enchanted');
        }
        if (self.ui && typeof self.ui.markInventoryDirty === 'function') self.ui.markInventoryDirty();
      },
      onTradeCompleted: function () {
        self._statsCounters.tradesCompleted++;
        if (MC.Advancements && typeof MC.Advancements.emit === 'function') {
          MC.Advancements.emit('trade_villager');
          MC.Advancements.emit('villager_traded');
        }
        if (self.ui && typeof self.ui.markInventoryDirty === 'function') self.ui.markInventoryDirty();
      },
      onCraftCompleted: function () {
        self._statsCounters.craftsCompleted++;
      },
      onAnvilApplied: function () {
        if (MC.Advancements && typeof MC.Advancements.emit === 'function') MC.Advancements.emit('anvil');
        if (self.ui && typeof self.ui.markInventoryDirty === 'function') self.ui.markInventoryDirty();
      },
      onReleasePointerLock: function () { self._releasePointerLock(); },
      onGraphicsPresetChange: function (presetName) { self.applyGraphicsPreset(presetName); },
      onOpenOnlineHub: function (tab) { self.openOnlineHub(tab); },
      onOpenSkinStudio: function () { self.openSkinStudio(); },
      onOpenShop: function (tab) { self.openShop(tab); },
      onOpenBlueprints: function () { self.openBlueprintsPanel(); },
      onOpenRealms: function (realmId) { self.openRealms(realmId); },
      onOpenWorldMap: function (worldId) { self.openWorldMap(worldId); },
      onOpenReplays: function (replayId) { self.openReplays(replayId); },
      onToggleReplayRecording: function () { self.toggleReplayRecording(); },
      onOpenSnapshots: function (worldId, worldName) { self.openSnapshots(worldId, worldName); },
      onOpenPacks: function (packId) { self.openPacks(packId); },
      onOpenInviteFriends: function () { self.openInviteFriends(); },
      onHostOnlineRoom: function (opts) { self.hostOnlineRoom(opts); },
      onJoinOnlineRoom: function (code, info) { self.joinOnlineRoom(code, info); },
      onLeaveRoom: function () { self.leaveOnlineRoom(); },
      onCloseRoom: function (code) { return self.closeOnlineRoom(code); },
      onToggleVoice: function () { self.toggleVoiceChat(); },
      onStartMiniGame: function (modeId) { self.startMiniGame(modeId); },
      onSkinStudioEquip: function () { self._syncLocalCosmetics(true); },
      onPublishSkin: function (payload) { self.publishSkinToGallery(payload); },
      onImportGallerySkin: function (item) { self.importGallerySkin(item); },
      onImportGalleryBlueprint: function (item) { self.importGalleryBlueprint(item); },
      onPlatformAuthChange: function (user) {
        self._hydrateCosmeticsFromUser(user);
        self._syncLocalCosmetics(false);
        if (self.ui && typeof self.ui.refreshAccountBadge === 'function') self.ui.refreshAccountBadge();
        if (user && MC.CloudWorlds && typeof MC.CloudWorlds.syncAllLocalToCloud === 'function') {
          Promise.resolve(MC.CloudWorlds.syncAllLocalToCloud()).then(function () {
            if (self.ui && typeof self.ui.refreshWorldList === 'function') self.ui.refreshWorldList();
          }).catch(function () {
            if (self.ui && typeof self.ui.refreshWorldList === 'function') self.ui.refreshWorldList();
          });
        } else if (self.ui && typeof self.ui.refreshWorldList === 'function') {
          self.ui.refreshWorldList();
        }
      },
      onCycleCameraMode: function () { return self.cycleCameraMode(); },
      onOpenEmoteWheel: function () { self.openEmoteWheel(); },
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

    // Ensure chest & automation container close SFX plays when modal closes
    if (this.ui && typeof this.ui.closeModal === 'function' && !this.ui._closeModalAudioWrapped) {
      var origCloseModal = this.ui.closeModal.bind(this.ui);
      this.ui._closeModalAudioWrapped = true;
      this.ui.closeModal = function () {
        var prevModal = self.ui.activeModal;
        var prevPos = self.ui.activeBlockPos;
        var ret = origCloseModal.apply(self.ui, arguments);
        if (prevModal === 'chest') {
          var be = (prevPos && self.world && typeof self.world.getBlockEntity === 'function')
            ? self.world.getBlockEntity(prevPos[0], prevPos[1], prevPos[2])
            : null;
          if (be && (be.type === 'hopper' || be.type === 'dispenser' || be.type === 'dropper')) {
            self._audioCall('playClick');
          } else {
            self._audioCall('playChestOpen', false);
          }
        }
        return ret;
      };
    }

    // Install extended Java Edition slash commands & @p/@s target selector support
    this._installExtendedCommands();

    // Sync MC.PerfHighFPS setting changes dynamically
    if (MC.PerfHighFPS && typeof MC.PerfHighFPS.onSettingsChange === 'function') {
      MC.PerfHighFPS.onSettingsChange(function (s) {
        self.perfSettings = s;
        if (self.framePacer && typeof self.framePacer.setMaxFps === 'function') {
          self.framePacer.setMaxFps(s.maxFps);
        }
        if (self.renderer && typeof self.renderer.resize === 'function') {
          self.renderer.resize(self.telemetry ? self.telemetry.getStats().fps : undefined);
        }
      });
    }

    // Ensure single unified toast stack via MC.UI.tickToasts (no duplicate standalone toasts)
    if (MC.Advancements && typeof MC.Advancements.configure === 'function') {
      try { MC.Advancements.configure({ standaloneToasts: false }); } catch (_) {}
    }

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
    if (MC.InputPolish && typeof MC.InputPolish.install === 'function') {
      MC.InputPolish.install(this);
    }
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
    if (!this._cachedSettings) {
      if (this.ui && this.ui.settings) {
        this._cachedSettings = this._normalizeSettings(Object.assign({}, this.settings || DEFAULT_SETTINGS, this.ui.settings));
      } else {
        this._cachedSettings = this.settings || this._normalizeSettings(null);
      }
    }
    return this._cachedSettings;
  };

  Game.prototype._applySettings = function (settings, persist) {
    var prevSmooth = this.settings ? this.settings.smoothLighting : true;
    var prevSkin = this.settings ? this.settings.playerSkin : null;
    var merged = this._normalizeSettings(Object.assign({}, this.settings || DEFAULT_SETTINGS, settings || {}));
    this.settings = merged;
    this._cachedSettings = merged;

    if (persist !== false && prevSkin && merged.playerSkin && merged.playerSkin !== prevSkin && MC.SkinStudio && typeof MC.SkinStudio.applyPreset === 'function') {
      var mappedPreset = merged.playerSkin === 'explorer' ? 'steve' : merged.playerSkin;
      try { MC.SkinStudio.applyPreset(mappedPreset); } catch (_) {}
    }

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
    var atmoMusic = MC.Atmosphere && MC.Atmosphere.Music ? MC.Atmosphere.Music : null;
    if (atmoMusic && typeof atmoMusic.stop === 'function') {
      atmoMusic.stop();
    }
    if (!merged.musicEnabled) {
      this._audioCall('stopMusic');
    } else if (this.ui && (this.ui.screen === 'playing' || (this.isPreview && this._titleMusicStarted))) {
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
    if (this.chunkBudgeter && typeof this.chunkBudgeter.removePending === 'function') {
      this.chunkBudgeter.removePending(key);
    }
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

    if (this.chunkBudgeter && typeof this.chunkBudgeter.clear === 'function') {
      this.chunkBudgeter.clear();
    }
    if (this._chunkMeshGen && typeof this._chunkMeshGen.clear === 'function') {
      this._chunkMeshGen.clear();
    }
    if (this._workerInFlight && typeof this._workerInFlight.clear === 'function') {
      this._workerInFlight.clear();
    }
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
    this.playTimeSec = (typeof record.playTimeSec === 'number' && isFinite(record.playTimeSec) && record.playTimeSec >= 0) ? record.playTimeSec : 0;

    var curSettings = this._getSettings();
    var mode = (record.gameMode || record.mode) === 'creative' ? 'creative' : 'survival';
    var rawSeed = record.seed != null ? record.seed : (Math.floor(Math.random() * 2147483646) + 1);
    var seed = (MC.Noise && typeof MC.Noise.normalizeSeed === 'function')
      ? MC.Noise.normalizeSeed(rawSeed)
      : rawSeed;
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

    if (this.chunkBudgeter && typeof this.chunkBudgeter.clear === 'function') {
      this.chunkBudgeter.clear();
    }
    if (this.renderer && typeof this.renderer.clearAllChunks === 'function') {
      this.renderer.clearAllChunks();
    }
    this._workerInFlight.clear();
    this._chunkMeshGen.clear();

    this.world = new MC.World(seed, { worldMode: worldMode });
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
    if (Array.isArray(record.blocks) && record.blocks.length > 0 && typeof this.world.applyBlockList === 'function') {
      this.world.applyBlockList(record.blocks);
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

    // Configure & restore advancements (unified toast pipeline + XP grant callback)
    if (MC.Advancements) {
      if (typeof MC.Advancements.configure === 'function') {
        MC.Advancements.configure({
          worldId: this.currentWorldMeta.id,
          onGrantXp: function (xp) {
            if (self.player && typeof self.player.addXP === 'function') {
              self.player.addXP(xp, self.audio);
            }
          },
          autoPersist: true,
          standaloneToasts: false
        });
      }
      if (isNew) {
        if (typeof MC.Advancements.reset === 'function') MC.Advancements.reset();
      } else if (record.advancements && typeof MC.Advancements.deserialize === 'function') {
        MC.Advancements.deserialize(record.advancements);
      } else if (record.advancements && typeof MC.Advancements.importState === 'function') {
        MC.Advancements.importState(record.advancements);
      } else if (record.worldState && record.worldState.advancements && typeof MC.Advancements.deserialize === 'function') {
        MC.Advancements.deserialize(record.worldState.advancements);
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
    this.weatherTimer = (typeof record.weatherTimer === 'number' && isFinite(record.weatherTimer) && record.weatherTimer > 0)
      ? record.weatherTimer
      : (180 + Math.random() * 180);

    var inv = MC.Inventory ? new MC.Inventory() : null;
    var sp = null;
    if (record.spawn && typeof record.spawn.x === 'number' && typeof record.spawn.z === 'number' && isFinite(record.spawn.x) && isFinite(record.spawn.z)) {
      var sx = record.spawn.x;
      var sz = record.spawn.z;
      var safeY = (typeof this.world.getSafeSpawnY === 'function')
        ? this.world.getSafeSpawnY(Math.floor(sx), Math.floor(sz))
        : (typeof this.world.getHighestBlockY === 'function' ? (this.world.getHighestBlockY(Math.floor(sx), Math.floor(sz)) + 2) : (Number(record.spawn.y) || 72));
      sp = { x: sx, y: Math.max(Number(record.spawn.y) || 0, safeY), z: sz };
    }
    if (!sp || typeof sp.x !== 'number') {
      sp = (MC.WorldModes && typeof MC.WorldModes.getSpawnPos === 'function')
        ? MC.WorldModes.getSpawnPos(worldMode, function () { return safeSpawnXYZ(self.world); })
        : safeSpawnXYZ(this.world);
    }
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
    // Always re-apply active Skin Studio skin & cosmetics on world start so custom/purchased skins persist
    this._syncLocalCosmetics(false);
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
    if (this.entities && typeof this.entities.importState === 'function') {
      var savedEntState = record.entityState || (record.worldState && record.worldState.entityState) || null;
      if (savedEntState) this.entities.importState(savedEntState);
    }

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
      if (MC.Atmosphere && MC.Atmosphere.Music && typeof MC.Atmosphere.Music.stop === 'function') {
        MC.Atmosphere.Music.stop();
      }
      if (curSettings.musicEnabled) {
        this._audioCall('startMusic');
      }
      this._requestPointerLockSafe();
    }

    if (isNew) {
      setTimeout(function () { self.saveCurrentWorld(false); }, 50);
    }

    // Start World Map auto-sync & broadcast Live Presence when entering a world
    if (MC.WorldMap && typeof MC.WorldMap.startAutoSync === 'function') {
      try { MC.WorldMap.startAutoSync(this); } catch (_) {}
    }
    if (MC.Presence && typeof MC.Presence.sendHeartbeat === 'function') {
      try { MC.Presence.sendHeartbeat(); } catch (_) {}
    }
  };

  Game.prototype._syncPlayerModeAliases = function () {
    if (!this.player) return;
    this.player.mode = this.player.gameMode;
    this.player.gamemode = this.player.gameMode;
  };

  // ==================== WORLD STORAGE ACTIONS (MC.CloudWorlds + Local Fallback) ====================
  Game.prototype.refreshWorldList = function () {
    var self = this;
    var provider = (MC.CloudWorlds && typeof MC.CloudWorlds.listWorlds === 'function')
      ? MC.CloudWorlds
      : (this.storage && typeof this.storage.listWorlds === 'function' ? this.storage : null);
    if (!provider) {
      this.ui.renderWorldList([]);
      return Promise.resolve([]);
    }
    return Promise.resolve(provider.listWorlds()).then(function (list) {
      self.ui.renderWorldList(list || []);
      return list || [];
    }).catch(function () {
      self.ui.renderWorldList([]);
      return [];
    });
  };

  Game.prototype.syncWorldsToCloud = function () {
    var self = this;
    if (!MC.CloudWorlds || typeof MC.CloudWorlds.syncAllLocalToCloud !== 'function') {
      if (this.ui) this.ui.showToast('Cloud sync service unavailable.');
      return Promise.resolve(null);
    }
    if (this.ui) this.ui.showToast('Syncing worlds to Cloud...');
    return Promise.resolve(MC.CloudWorlds.syncAllLocalToCloud()).then(function (res) {
      var upCount = (res && Array.isArray(res.uploaded))
        ? res.uploaded.length
        : (res && typeof res.uploaded === 'number' ? res.uploaded : 0);
      var updCount = (res && Array.isArray(res.updated))
        ? res.updated.length
        : (res && typeof res.updated === 'number' ? res.updated : 0);
      var synced = upCount + updCount;
      if (self.ui) {
        self.ui.showToast(synced > 0 ? ('Synced ' + synced + ' world' + (synced === 1 ? '' : 's') + ' to Cloud!') : 'All worlds are synced with Cloud!');
      }
      return self.refreshWorldList().then(function () { return res; });
    }).catch(function (err) {
      if (self.ui) self.ui.showToast('Cloud sync failed: ' + ((err && err.message) || 'error'));
      return null;
    });
  };

  Game.prototype.startQuickWorld = function (mode, seed, worldMode, customName) {
    var self = this;
    var gm = mode === 'creative' ? 'creative' : 'survival';
    var name = (typeof customName === 'string' && customName.trim())
      ? customName.trim()
      : (gm === 'creative' ? 'Creative World' : 'Survival World');
    var seedVal = seed != null ? seed : (Math.floor(Math.random() * 2147483646) + 1);
    var wm = (MC.WorldModes && typeof MC.WorldModes.normalizeMode === 'function')
      ? MC.WorldModes.normalizeMode(worldMode || (this.ui && this.ui.worldMode) || 'default')
      : (worldMode || 'default');

    var provider = (MC.CloudWorlds && typeof MC.CloudWorlds.createWorld === 'function')
      ? MC.CloudWorlds
      : (this.storage && typeof this.storage.createWorld === 'function' ? this.storage : null);
    if (provider) {
      return Promise.resolve(provider.createWorld({ name: name, seed: seedVal, gameMode: gm, worldMode: wm }))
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

    var provider = (MC.CloudWorlds && typeof MC.CloudWorlds.createWorld === 'function')
      ? MC.CloudWorlds
      : (this.storage && typeof this.storage.createWorld === 'function' ? this.storage : null);
    if (provider) {
      return Promise.resolve(provider.createWorld({ name: name, seed: seed, gameMode: gm, worldMode: wm }))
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
    var provider = (MC.CloudWorlds && typeof MC.CloudWorlds.loadWorld === 'function')
      ? MC.CloudWorlds
      : (this.storage && typeof this.storage.loadWorld === 'function' ? this.storage : null);
    if (!provider) return Promise.resolve(null);
    return Promise.resolve(provider.loadWorld(id)).then(function (rec) {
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
    var provider = (MC.CloudWorlds && typeof MC.CloudWorlds.deleteWorld === 'function')
      ? MC.CloudWorlds
      : (this.storage && typeof this.storage.deleteWorld === 'function' ? this.storage : null);
    if (!provider) return Promise.resolve();
    return Promise.resolve(provider.deleteWorld(id)).then(function () {
      self.ui.showToast('World deleted.');
      return self.refreshWorldList();
    });
  };

  Game.prototype.exportWorldById = function (id) {
    var self = this;
    var provider = (MC.CloudWorlds && typeof MC.CloudWorlds.loadWorld === 'function')
      ? MC.CloudWorlds
      : (this.storage && typeof this.storage.loadWorld === 'function' ? this.storage : null);
    if (!provider) return Promise.resolve();
    return Promise.resolve(provider.loadWorld(id)).then(function (rec) {
      if (!rec) return;
      var json = (self.storage && typeof self.storage.exportWorldJSON === 'function')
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
    if (MC.CloudWorlds && typeof MC.CloudWorlds.importWorldJSON === 'function') {
      return Promise.resolve(MC.CloudWorlds.importWorldJSON(jsonStr)).then(function (rec) {
        self.ui.showToast('Imported "' + ((rec && rec.name) || 'World') + '"');
        return self.refreshWorldList();
      }).catch(function (err) {
        self.ui.showToast('Import failed: ' + (err && err.message ? err.message : 'Invalid JSON'));
      });
    }
    if (!this.storage || typeof this.storage.importWorldJSON !== 'function') return Promise.resolve();
    return Promise.resolve(this.storage.importWorldJSON(jsonStr)).then(function (rec) {
      self.ui.showToast('Imported "' + (rec && rec.name ? rec.name : 'World') + '"');
      return self.refreshWorldList();
    }).catch(function (err) {
      self.ui.showToast('Import failed: ' + (err && err.message ? err.message : 'Invalid JSON'));
    });
  };

  Game.prototype._buildSavePayload = function (captureThumb) {
    if (this.isPreview || !this.world || !this.player || !this.currentWorldMeta) return null;
    var curSettings = this._getSettings();
    var thumb = this._lastThumbnail || '';
    if (captureThumb === true && MC.CloudWorlds && typeof MC.CloudWorlds.captureThumbnail === 'function' && this.canvas) {
      try {
        if (this.renderer && typeof this.renderer.renderFreshForCapture === 'function') {
          this.renderer.renderFreshForCapture();
        }
        var freshThumb = MC.CloudWorlds.captureThumbnail(this.canvas) || '';
        if (freshThumb) {
          thumb = freshThumb;
          this._lastThumbnail = freshThumb;
        }
      } catch (_) {}
    }
    var advState = null;
    if (MC.Advancements) {
      if (typeof MC.Advancements.serialize === 'function') advState = MC.Advancements.serialize();
      else if (typeof MC.Advancements.exportState === 'function') advState = MC.Advancements.exportState();
    }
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
      playTimeSec: Math.floor(this.playTimeSec || 0),
      thumbnail: thumb,
      weather: this.weather,
      weatherTimer: this.weatherTimer,
      player: typeof this.player.serialize === 'function' ? this.player.serialize() : null,
      inventory: (this.player.inventory && typeof this.player.inventory.serialize === 'function')
        ? this.player.inventory.serialize()
        : null,
      enderChest: Array.isArray(this.world.enderChest) ? this.world.enderChest : null,
      advancements: advState,
      modifications: typeof this.world.exportModifications === 'function' ? this.world.exportModifications() : null,
      worldState: typeof this.world.exportState === 'function' ? this.world.exportState() : null,
      entityState: (this.entities && typeof this.entities.exportState === 'function') ? this.entities.exportState() : null,
      createdAt: this.currentWorldMeta.createdAt
    };
  };

  Game.prototype.saveCurrentWorld = function (notify, captureThumbnail) {
    var self = this;
    if (!notify && this.currentWorldMeta && String(this.currentWorldMeta.id || '').indexOf('mp_') === 0) {
      return Promise.resolve(null);
    }
    var doThumb = (captureThumbnail !== undefined) ? !!captureThumbnail : !!notify;
    var payload = this._buildSavePayload(doThumb);
    if (!payload) return Promise.resolve(null);
    if (MC.CloudWorlds && typeof MC.CloudWorlds.saveWorld === 'function') {
      return Promise.resolve(MC.CloudWorlds.saveWorld(payload, { canvas: doThumb ? this.canvas : null, background: !notify })).then(function (saved) {
        if (saved && saved.quotaWarning && self.ui) {
          self.ui.showToast('Storage nearly full — some cloud/local data may not fit.');
        } else if (notify && self.ui) {
          self.ui.showToast('World saved!');
        }
        return saved;
      }).catch(function (err) {
        if (notify && self.ui) {
          self.ui.showToast('Save failed: ' + (err && err.message ? err.message : 'storage error'));
        }
        return null;
      });
    }
    if (!this.storage || typeof this.storage.saveWorld !== 'function') {
      return Promise.resolve(null);
    }
    return Promise.resolve(this.storage.saveWorld(payload)).then(function (saved) {
      if (notify && self.ui) self.ui.showToast('World saved!');
      return saved;
    }).catch(function (err) {
      if (notify && self.ui) {
        self.ui.showToast('Save failed: ' + (err && err.message ? err.message : 'storage error'));
      }
      return null;
    });
  };

  Game.prototype.quitToTitle = function () {
    var self = this;
    if (this.chunkBudgeter && typeof this.chunkBudgeter.clear === 'function') {
      this.chunkBudgeter.clear();
    }
    this._releasePointerLock();
    this._clearInputs();
    this._audioCall('stopMusic');
    this._audioCall('stopDisc');
    if (MC.Atmosphere && MC.Atmosphere.Music && typeof MC.Atmosphere.Music.stop === 'function') {
      try { MC.Atmosphere.Music.stop(); } catch (_) {}
    }
    if (MC.Advancements && typeof MC.Advancements.isOpen === 'function' && MC.Advancements.isOpen()) {
      try { MC.Advancements.close(); } catch (_) {}
    }
    if (MC.Multiplayer && typeof MC.Multiplayer.isConnected === 'function' && MC.Multiplayer.isConnected()) {
      try {
        if (typeof this.leaveOnlineRoom === 'function') this.leaveOnlineRoom({ silent: true });
        else if (typeof MC.Multiplayer.leaveRoom === 'function') MC.Multiplayer.leaveRoom();
        else if (typeof MC.Multiplayer.disconnect === 'function') MC.Multiplayer.disconnect();
      } catch (_) {}
    } else if (this.ui && typeof this.ui.updateRoomHud === 'function') {
      try { this.ui.updateRoomHud(null); } catch (_) {}
    }
    if (MC.WorldMap && typeof MC.WorldMap.stopAutoSync === 'function') {
      try { MC.WorldMap.stopAutoSync(); } catch (_) {}
    }
    if (MC.Realms && typeof MC.Realms.leaveRealm === 'function') {
      try {
        var activeR = typeof MC.Realms.getActiveSession === 'function' ? MC.Realms.getActiveSession() : null;
        if (activeR && activeR.active) MC.Realms.leaveRealm();
      } catch (_) {}
    }
    this.activeRealm = null;
    if (MC.Replays) {
      try {
        if (typeof MC.Replays.isRecording === 'function' && MC.Replays.isRecording() && typeof MC.Replays.stopRecording === 'function') {
          MC.Replays.stopRecording({ silent: true });
          if (this.ui && typeof this.ui.updateReplayRecordButton === 'function') this.ui.updateReplayRecordButton(false);
        }
        if (typeof MC.Replays.isPlaying === 'function' && MC.Replays.isPlaying() && typeof MC.Replays.stopPlayback === 'function') {
          MC.Replays.stopPlayback({ silent: true });
        }
      } catch (_) {}
    }
    this.saveCurrentWorld(false, true).then(function () {
      self._startPreviewWorld();
      self.ui.setScreen('title');
      self.refreshWorldList();
      if (MC.Presence && typeof MC.Presence.sendHeartbeat === 'function') {
        try { MC.Presence.sendHeartbeat({ status: 'online', activity_text: 'Online', join_type: null, join_target: null }); } catch (_) {}
      }
      if (MC.Platform && typeof MC.Platform.heartbeat === 'function') {
        try { MC.Platform.heartbeat(''); } catch (_) {}
      }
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
    if (!this.world || this.isPreview) return null;
    var canonicalSeed = (MC.Noise && typeof MC.Noise.normalizeSeed === 'function')
      ? MC.Noise.normalizeSeed(this.world.seed)
      : (this.world.seed | 0);
    var wm = this.world.worldMode || (this.currentWorldMeta && this.currentWorldMeta.worldMode) || 'default';
    var gm = this.player ? this.player.gameMode : 'survival';
    var spawn = this.player
      ? { x: Number(this.player.x) || 0, y: Number(this.player.y) || 72, z: Number(this.player.z) || 0 }
      : { x: 0, y: 72, z: 0 };
    return {
      seed: canonicalSeed,
      seedInt: canonicalSeed,
      worldMode: wm,
      gameMode: gm,
      dimension: this.world.dimension || 'overworld',
      worldName: (this.currentWorldMeta && this.currentWorldMeta.name) || 'OpenVoxel World',
      worldFingerprint: typeof this.world.getWorldFingerprint === 'function' ? this.world.getWorldFingerprint() : '',
      spawn: spawn,
      initialBlocks: typeof this.world.exportModifiedBlockList === 'function' ? this.world.exportModifiedBlockList(5000) : [],
      blockEntities: (MC.MPCoopSync && typeof MC.MPCoopSync.exportBlockEntitiesSnapshot === 'function')
        ? MC.MPCoopSync.exportBlockEntitiesSnapshot(this.world)
        : [],
      worldMods: typeof this.world.exportModifications === 'function' ? this.world.exportModifications() : null,
      dayTime: this.dayTime,
      dayCount: this.dayCount,
      weather: this.weather
    };
  };

  Game.prototype._attachMultiplayerSessionSystems = function (isHost, welcomeSnapshot) {
    if (MC.MPCoopSync && typeof MC.MPCoopSync.attach === 'function') {
      MC.MPCoopSync.attach(this);
      if (welcomeSnapshot && typeof MC.MPCoopSync.handleWelcomeSnapshot === 'function') {
        MC.MPCoopSync.handleWelcomeSnapshot(welcomeSnapshot);
      }
    }
    if (MC.MPEntitiesPvP) {
      if (typeof MC.MPEntitiesPvP.attach === 'function') {
        MC.MPEntitiesPvP.attach({
          multiplayer: MC.Multiplayer,
          world: this.world,
          player: this.player,
          entities: this.entities,
          ui: this.ui,
          audio: this.audio,
          isHost: Boolean(isHost)
        });
      }
      if (this.entities) {
        this.entities._mpGuestManaged = !Boolean(isHost);
      }
      if (typeof MC.MPEntitiesPvP.initHud === 'function') {
        var self = this;
        MC.MPEntitiesPvP.initHud({
          multiplayer: MC.Multiplayer,
          showPill: false,
          isInGame: function () {
            return Boolean(!self.isPreview && self.ui && (self.ui.screen === 'playing' || self.ui.screen === 'pause'));
          }
        });
      }
      if (typeof MC.MPEntitiesPvP.setConnectionState === 'function') {
        var ws = (MC.Multiplayer && typeof MC.Multiplayer.getTransportStats === 'function')
          ? MC.Multiplayer.getTransportStats()
          : null;
        MC.MPEntitiesPvP.setConnectionState('connected', ws);
      }
    }
  };

  Game.prototype._resetMultiplayerSessionSystems = function () {
    if (this._mpSleeping && MC.MPCoopSync && typeof MC.MPCoopSync.leaveBed === 'function') {
      try { MC.MPCoopSync.leaveBed(); } catch (_) {}
    }
    this._mpSleeping = false;
    if (this.entities) {
      this.entities._mpGuestManaged = false;
    }
    if (MC.MPEntitiesPvP) {
      if (typeof MC.MPEntitiesPvP.setConnectionState === 'function') {
        try { MC.MPEntitiesPvP.setConnectionState('offline'); } catch (_) {}
      }
      if (typeof MC.MPEntitiesPvP.reset === 'function') {
        try { MC.MPEntitiesPvP.reset(); } catch (_) {}
      }
    }
  };

  Game.prototype._initMultiplayer = function () {
    if (this._mpListenersBound || !MC.Multiplayer) return;
    this._mpListenersBound = true;
    var self = this;
    if (MC.MPCoopSync && typeof MC.MPCoopSync.attach === 'function') {
      MC.MPCoopSync.attach(this);
    }

    if (typeof MC.Multiplayer.onBlockEdit === 'function') {
      MC.Multiplayer.onBlockEdit(function (evt) {
        if (!evt || !self.world || self.isPreview) return;
        var targetDim = evt.dim || evt.dimension || 'overworld';
        var meta = (typeof evt.meta === 'number') ? (evt.meta & 255) : 0;
        if (typeof self.world.applyRemoteBlockEdit === 'function') {
          self.world.applyRemoteBlockEdit(targetDim, evt.x, evt.y, evt.z, evt.id, meta);
        } else {
          var curDim = self.world.dimension || 'overworld';
          if (targetDim === curDim) {
            if (meta !== 0) self.world.setBlock(evt.x, evt.y, evt.z, evt.id, meta, { recordMod: true });
            else self.world.setBlock(evt.x, evt.y, evt.z, evt.id, { recordMod: true, meta: 0 });
            if (typeof self.world.updateRedstone === 'function') self.world.updateRedstone(evt.x, evt.y, evt.z);
          }
        }
        if (MC.WorldMap && typeof MC.WorldMap.markChunkDirty === 'function') {
          try { MC.WorldMap.markChunkDirty(Math.floor(evt.x) >> 4, Math.floor(evt.z) >> 4); } catch (_) {}
        }
        if (MC.Snapshots && typeof MC.Snapshots.markDirty === 'function') {
          try { MC.Snapshots.markDirty(); } catch (_) {}
        }
      });
    }

    if (typeof MC.Multiplayer.onPeerChange === 'function') {
      MC.Multiplayer.onPeerChange(function (evt) {
        if (!evt) return;
        if (evt.type === 'host_migrated' && MC.MPEntitiesPvP && typeof MC.MPEntitiesPvP.onHostChanged === 'function') {
          var isNowHost = Boolean(evt.isNowHost || (MC.Multiplayer.isHost && MC.Multiplayer.isHost()));
          MC.MPEntitiesPvP.onHostChanged(isNowHost, self.entities);
          if (self.entities) self.entities._mpGuestManaged = !isNowHost;
        }
        var st = evt.status || (MC.Multiplayer.getStatus ? MC.Multiplayer.getStatus() : null);
        if (self.ui && typeof self.ui.updateRoomHud === 'function') {
          var vSt = (MC.Voice && typeof MC.Voice.getState === 'function') ? MC.Voice.getState() : null;
          self.ui.updateRoomHud(st, vSt);
        }
        if (self.ui && typeof self.ui.updatePauseMultiplayerStrip === 'function') {
          self.ui.updatePauseMultiplayerStrip(st);
        }
      });
    }

    if (typeof MC.Multiplayer.onTransportStatsChange === 'function') {
      MC.Multiplayer.onTransportStatsChange(function (stats) {
        var st = MC.Multiplayer.getStatus ? MC.Multiplayer.getStatus() : null;
        if (self.ui && typeof self.ui.updateRoomHud === 'function') {
          var vSt = (MC.Voice && typeof MC.Voice.getState === 'function') ? MC.Voice.getState() : null;
          self.ui.updateRoomHud(st, vSt);
        }
        if (MC.MPEntitiesPvP && typeof MC.MPEntitiesPvP.setConnectionState === 'function' && st) {
          MC.MPEntitiesPvP.setConnectionState(st.connected ? (st.connectionState || 'connected') : 'offline', stats);
        }
      });
    }

    if (typeof MC.Multiplayer.onEntitySnapshot === 'function') {
      MC.Multiplayer.onEntitySnapshot(function (evt) {
        if (!evt || !self.entities || self.isPreview) return;
        if (!MC.MPEntitiesPvP || typeof MC.MPEntitiesPvP.applyEntitySnapshot !== 'function') return;
        if (MC.Multiplayer.isHost && MC.Multiplayer.isHost()) return;
        var snap = evt.snap || evt;
        if (snap && (Array.isArray(snap.mobs) || Array.isArray(snap.projectiles) || Array.isArray(snap.tnt))) {
          MC.MPEntitiesPvP.applyEntitySnapshot(self.entities, snap, Date.now());
        }
      });
    }

    if (typeof MC.Multiplayer.onEntityIntent === 'function') {
      MC.Multiplayer.onEntityIntent(function (evt) {
        if (!evt || !self.entities || self.isPreview) return;
        if (!MC.MPEntitiesPvP || typeof MC.MPEntitiesPvP.handleHostEntityIntent !== 'function') return;
        if (!(MC.Multiplayer.isHost && MC.Multiplayer.isHost())) return;
        var intent = evt.intent || evt;
        MC.MPEntitiesPvP.handleHostEntityIntent(intent, evt.peerId || evt.senderId || '', self.entities, {
          world: self.world,
          audio: self.audio,
          player: self.player,
          ui: self.ui,
          multiplayer: MC.Multiplayer
        });
      });
    }

    if (typeof MC.Multiplayer.onCombat === 'function') {
      MC.Multiplayer.onCombat(function (evt) {
        if (!evt || !self.player || self.isPreview) return;
        if (!MC.MPEntitiesPvP || typeof MC.MPEntitiesPvP.applyIncomingPvpHit !== 'function') return;
        MC.MPEntitiesPvP.applyIncomingPvpHit(self.player, evt, {
          world: self.world,
          audio: self.audio,
          ui: self.ui,
          multiplayer: MC.Multiplayer,
          pvpEnabled: self.world ? self.world.pvpEnabled : undefined
        });
      });
    }

    if (typeof MC.Multiplayer.onConnectionStateChange === 'function') {
      MC.Multiplayer.onConnectionStateChange(function (evt) {
        if (!evt) return;
        var st = MC.Multiplayer.getStatus ? MC.Multiplayer.getStatus() : null;
        if (MC.MPEntitiesPvP && typeof MC.MPEntitiesPvP.setConnectionState === 'function') {
          var ws = MC.Multiplayer.getTransportStats ? MC.Multiplayer.getTransportStats() : null;
          MC.MPEntitiesPvP.setConnectionState(evt.state || 'offline', ws);
        }
        if (self.ui) {
          if (typeof self.ui.updateRoomHud === 'function') self.ui.updateRoomHud(st);
          if (typeof self.ui.updatePauseMultiplayerStrip === 'function') self.ui.updatePauseMultiplayerStrip(st);
          if (evt.state === 'reconnecting' && evt.previousState === 'connected') {
            var rLabel = evt.roomCode ? (' ' + evt.roomCode) : '';
            if (typeof self.ui.showActionbar === 'function') {
              self.ui.showActionbar('Reconnecting to room' + rLabel + '...');
            }
          } else if (evt.state === 'connected' && evt.previousState === 'reconnecting') {
            var okLabel = evt.roomCode ? (' ' + evt.roomCode) : '';
            if (typeof self.ui.showActionbar === 'function') {
              self.ui.showActionbar('Reconnected to room' + okLabel + '!');
            }
            self.ui.showToast('Reconnected to room' + okLabel + '!');
          }
        }
      });
    }

    if (typeof MC.Multiplayer.onSettingsChange === 'function') {
      MC.Multiplayer.onSettingsChange(function (evt) {
        if (!evt) return;
        if (self.world && typeof evt.pvpEnabled === 'boolean') {
          self.world.pvpEnabled = evt.pvpEnabled;
        }
        var st = MC.Multiplayer.getStatus ? MC.Multiplayer.getStatus() : null;
        if (self.ui) {
          if (typeof self.ui.updateRoomHud === 'function') self.ui.updateRoomHud(st);
          if (typeof self.ui.updatePauseMultiplayerStrip === 'function') self.ui.updatePauseMultiplayerStrip(st);
          if (evt.from && typeof evt.pvpEnabled === 'boolean' && typeof self.ui.showActionbar === 'function') {
            self.ui.showActionbar('Host ' + (evt.pvpEnabled ? 'enabled' : 'disabled') + ' PvP');
          }
        }
      });
    }

    if (typeof MC.Multiplayer.onRoomClosed === 'function') {
      MC.Multiplayer.onRoomClosed(function (evt) {
        self._resetMultiplayerSessionSystems();
        var closedCode = (evt && evt.code) ? (' ' + evt.code) : '';
        var msg = (evt && evt.message) || ('Room' + closedCode + ' was closed by the host.');
        if (self.ui) {
          if (typeof self.ui.updateRoomHud === 'function') self.ui.updateRoomHud(null);
          if (typeof self.ui.updatePauseMultiplayerStrip === 'function') self.ui.updatePauseMultiplayerStrip(null);
          self.ui.showToast(msg);
        }
        if (!self.isPreview) {
          self.quitToTitle();
        }
      });
    }

    if (MC.Messaging && typeof MC.Messaging.onDirectMessage === 'function') {
      MC.Messaging.onDirectMessage(function (dm) {
        if (self.ui) self.ui.addChatMessage('[DM from ' + dm.from + '] ' + dm.body, 'sys');
      });
    }

    if (typeof MC.Multiplayer.onWelcome === 'function') {
      MC.Multiplayer.onWelcome(function (welcome) {
        if (!welcome) return;
        // Skip duplicate rebuild when joinOnlineRoom() is already applying the V2 server snapshot
        if (self._mpJoiningOnline) return;
        var hostName = welcome.hostName || 'Host';
        var targetDim = (welcome.dimension === 'nether' || welcome.dimension === 'end') ? welcome.dimension : 'overworld';
        var mods = welcome.worldMods || welcome.modifications || null;

        var rawWelcomeSeed = welcome.seedInt != null ? welcome.seedInt : welcome.seed;
        var welcomeSeedNum = (rawWelcomeSeed != null && MC.Noise && typeof MC.Noise.normalizeSeed === 'function')
          ? MC.Noise.normalizeSeed(rawWelcomeSeed)
          : ((welcome.seed != null && MC.Noise && typeof MC.Noise.stringToSeed === 'function')
            ? MC.Noise.stringToSeed(welcome.seed)
            : (rawWelcomeSeed != null ? (Number(rawWelcomeSeed) | 0) : null));
        var welcomeWorldMode = (MC.WorldModes && typeof MC.WorldModes.normalizeMode === 'function')
          ? MC.WorldModes.normalizeMode(welcome.worldMode || 'default')
          : (welcome.worldMode || 'default');
        var welcomeGameMode = welcome.gameMode === 'creative' ? 'creative' : 'survival';
        var inActiveRealm = Boolean(
          self.activeRealm ||
          (MC.Realms && typeof MC.Realms.getActiveSession === 'function' && MC.Realms.getActiveSession().active)
        );

        var seedMismatch = welcomeSeedNum != null && (!self.world || (self.world.seed !== welcomeSeedNum));
        var modeMismatch = !inActiveRealm && self.world && welcome.worldMode &&
          (self.world.worldMode || 'default') !== welcomeWorldMode;

        if (!inActiveRealm && (self.isPreview || !self.world || seedMismatch || modeMismatch)) {
          self._closeAllMenusForJoin();
          var guestRec = {
            id: 'mp_' + String(welcome.roomCode || welcome.room || 'session').replace(/[^a-z0-9_-]+/gi, '_'),
            name: welcome.worldName || ('Multiplayer (' + (welcome.roomCode || welcome.room || hostName) + ')'),
            seed: welcomeSeedNum != null ? welcomeSeedNum : 1337,
            worldMode: welcomeWorldMode,
            dimension: targetDim,
            gameMode: welcome.gameMode ? welcomeGameMode : (self.player ? self.player.gameMode : 'survival'),
            dayTime: typeof welcome.dayTime === 'number' ? welcome.dayTime : 0.14,
            dayCount: typeof welcome.dayCount === 'number' ? welcome.dayCount : 1,
            weather: welcome.weather || 'clear',
            spawn: welcome.spawn || null,
            modifications: mods,
            blocks: Array.isArray(welcome.blocks) ? welcome.blocks : null
          };
          self._startWorldInternal(guestRec, false);
        } else {
          if (!inActiveRealm && mods && typeof self.world.importModifications === 'function') {
            self.world.importModifications(mods);
          }
          if (!inActiveRealm && Array.isArray(welcome.blocks) && welcome.blocks.length > 0 && typeof self.world.applyBlockList === 'function') {
            self.world.applyBlockList(welcome.blocks);
          }
          if (self.player && welcome.gameMode && self.player.gameMode !== welcomeGameMode) {
            if (typeof self.player.setGameMode === 'function') self.player.setGameMode(welcomeGameMode);
            else self.player.gameMode = welcomeGameMode;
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
          if (self.ui && self.ui.screen !== 'playing' && typeof self.ui.setScreen === 'function') {
            self.ui.setScreen('playing');
          }
        }

        if (self.ui) {
          self.ui.addChatMessage('Connected to ' + hostName + "'s world!", 'sys');
          if (typeof self.ui.updateRoomHud === 'function' && typeof MC.Multiplayer.getStatus === 'function') {
            self.ui.updateRoomHud(MC.Multiplayer.getStatus());
          }
        }
        self._attachMultiplayerSessionSystems(Boolean(welcome.isHost), welcome);
        self._syncLocalCosmetics(true);
      });
    }

    if (typeof MC.Multiplayer.onCosmetics === 'function') {
      MC.Multiplayer.onCosmetics(function (arg1, arg2, arg3, arg4) {
        var evt = (arg1 && typeof arg1 === 'object')
          ? arg1
          : (arg4 && typeof arg4 === 'object' ? arg4 : { peerId: arg1, skin: arg2, cosmetics: arg3 });
        if (!evt) return;
        var pid = evt.peerId || evt.id || (typeof arg1 === 'string' ? arg1 : null);
        if (!pid) return;
        var cosObj = (evt.cosmetics && typeof evt.cosmetics === 'object') ? evt.cosmetics : (arg3 && typeof arg3 === 'object' ? arg3 : null);
        if (cosObj) {
          self._remoteCosmetics[pid] = cosObj;
        }
        var rawSkin = evt.skin !== undefined ? evt.skin : (typeof arg2 === 'string' || ArrayBuffer.isView(arg2) ? arg2 : null);
        if (rawSkin && self.renderer && typeof self.renderer.setRemotePlayerSkin === 'function') {
          if (ArrayBuffer.isView(rawSkin) && rawSkin.length === 64 * 64 * 4) {
            self.renderer.setRemotePlayerSkin(pid, rawSkin);
          } else if (typeof rawSkin === 'string' && rawSkin.charAt(0) === '{' && MC.SkinStudio && typeof MC.SkinStudio.importCompactJSON === 'function') {
            try {
              var decoded = MC.SkinStudio.importCompactJSON(rawSkin);
              var px = (decoded && decoded.pixels) ? decoded.pixels : decoded;
              if (ArrayBuffer.isView(px) && px.length === 64 * 64 * 4) {
                self.renderer.setRemotePlayerSkin(pid, px);
              }
            } catch (_) {}
          } else if (typeof rawSkin === 'string' && MC.SkinStudio && typeof MC.SkinStudio.getPresetPixels === 'function') {
            try {
              var presetPx = MC.SkinStudio.getPresetPixels(rawSkin);
              if (presetPx && presetPx.length === 64 * 64 * 4) {
                self.renderer.setRemotePlayerSkin(pid, presetPx);
              }
            } catch (_) {}
          }
        }
      });
    }

    if (typeof MC.Multiplayer.onEmote === 'function') {
      MC.Multiplayer.onEmote(function (arg1, arg2, arg3) {
        var evt = (arg1 && typeof arg1 === 'object')
          ? arg1
          : (arg3 && typeof arg3 === 'object' ? arg3 : { peerId: arg1, emoteId: arg2 });
        if (!evt) return;
        var pid = evt.peerId || evt.id || (typeof arg1 === 'string' ? arg1 : null);
        var emoteId = evt.emoteId || evt.emote || (typeof arg2 === 'string' ? arg2 : null);
        if (!pid || !emoteId) return;
        var dur = 3.0;
        if (MC.Shop && typeof MC.Shop.getVisualSpec === 'function') {
          var es = MC.Shop.getVisualSpec(String(emoteId));
          if (es && typeof es.durationSec === 'number' && es.durationSec > 0) dur = es.durationSec;
        }
        self._remoteEmotes[pid] = { id: String(emoteId), startedAt: self.timeSec, duration: dur, until: self.timeSec + Math.max(2.0, dur) };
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

  Game.prototype.setCameraMode = function (mode, opts) {
    if (!this.player) return 0;
    var m = ((Math.floor(mode || 0) % 3) + 3) % 3;
    if (!opts || !opts.fromEmote) {
      this._emotePrevCameraMode = null;
    }
    this.player.cameraMode = m;
    var label = CAMERA_MODE_LABELS[m] || CAMERA_MODE_LABELS[0];
    if (this.ui) {
      if (typeof this.ui.setCameraMode === 'function') {
        this.ui.setCameraMode(m, label);
      } else if (typeof this.ui.showToast === 'function' && (!opts || !opts.silent)) {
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

    if (this.chunkBudgeter && typeof this.chunkBudgeter.clear === 'function') {
      this.chunkBudgeter.clear();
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
    if (MC.Advancements && typeof MC.Advancements.emit === 'function') {
      MC.Advancements.emit('dimension_changed', { dimension: dim });
    }
    if (MC.Atmosphere && MC.Atmosphere.Music && typeof MC.Atmosphere.Music.setDimension === 'function') {
      MC.Atmosphere.Music.setDimension(dim);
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
        this.dayTime = 0.02; // Dawn (sunrise)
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
    var handledLevelAudio = false;
    if (typeof this.player.addXP === 'function') {
      res = this.player.addXP(amt, this.audio);
      handledLevelAudio = true;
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
    if (!handledLevelAudio && res && res.leveledUp) this._audioCall('playLevelUp');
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

  Game.prototype.dropSelectedItem = function (dropAll) {
    if (!this.player || !this.player.inventory || !this.entities) return;
    var sel = this.player.inventory.getSelected();
    if (!sel || !sel.id || sel.count <= 0) return;
    var itemId = sel.id;
    var dropCount = dropAll ? sel.count : 1;
    var metaOpts = {
      vx: 0,
      vy: 0,
      vz: 0,
      pickupDelay: 1.5
    };
    if (typeof sel.durability === 'number' && isFinite(sel.durability)) {
      metaOpts.durability = sel.durability;
    }
    if (sel.enchants && typeof sel.enchants === 'object') {
      metaOpts.enchants = Object.assign({}, sel.enchants);
    }
    if (typeof sel.customName === 'string' && sel.customName) {
      metaOpts.customName = sel.customName;
    }
    if (!this.player.inventory.consumeSelected(dropCount)) return;

    var eye = this.player.getEyePosition();
    var fwd = this.player.getForward();
    metaOpts.vx = fwd[0] * 5.2;
    metaOpts.vy = Math.max(1.5, fwd[1] * 4.0 + 1.8);
    metaOpts.vz = fwd[2] * 5.2;
    this.entities.spawnDrop(
      eye[0] + fwd[0] * 0.7,
      eye[1] - 0.25,
      eye[2] + fwd[2] * 0.7,
      itemId,
      dropCount,
      metaOpts
    );
    this.ui.markInventoryDirty();
  };

  Game.prototype.pickTargetedBlock = function () {
    if (!this.player || !this.player.inventory || !this.world || this.isPreview) return false;
    var hit = this.player.targetHit;
    if (!hit || !hit.blockId) return false;
    var bid = hit.blockId;
    var inv = this.player.inventory;
    var B = MC.BLOCKS || {};
    var I = MC.ITEMS || {};
    var pickId = bid;
    if (bid === B.FURNACE_LIT) pickId = B.FURNACE || bid;
    else if (bid === B.OAK_DOOR_OPEN || bid === B.OAK_DOOR_CLOSED) pickId = I.OAK_DOOR || B.OAK_DOOR_CLOSED || bid;
    else if (bid === B.REDSTONE_ORE_LIT) pickId = B.REDSTONE_ORE || bid;

    // 1. Check hotbar first
    for (var h = 0; h < 9; h++) {
      if (inv.slots[h] && inv.slots[h].id === pickId && inv.slots[h].count > 0) {
        this.selectHotbarSlot(h);
        this._audioCall('playClick');
        return true;
      }
    }
    // 2. Check main backpack -> swap into current (or empty) hotbar slot
    for (var b = 9; b < inv.slots.length; b++) {
      if (inv.slots[b] && inv.slots[b].id === pickId && inv.slots[b].count > 0) {
        var targetSlot = inv.selectedSlot;
        for (var e = 0; e < 9; e++) {
          if (!inv.slots[e]) { targetSlot = e; break; }
        }
        inv.swapSlots(targetSlot, b);
        this.selectHotbarSlot(targetSlot);
        this._audioCall('playClick');
        if (this.ui) this.ui.markInventoryDirty();
        return true;
      }
    }
    // 3. Creative mode: place item directly into empty/current hotbar slot
    if (this.player.gameMode === 'creative') {
      var info = (MC.Registry && typeof MC.Registry.getItemInfo === 'function')
        ? MC.Registry.getItemInfo(pickId)
        : null;
      if (info || (MC.Registry && typeof MC.Registry.getBlockInfo === 'function' && MC.Registry.getBlockInfo(pickId))) {
        var cSlot = inv.selectedSlot;
        for (var c = 0; c < 9; c++) {
          if (!inv.slots[c]) { cSlot = c; break; }
        }
        var maxSt = (info && info.maxStack) ? info.maxStack : 64;
        inv.setSlot(cSlot, { id: pickId, count: maxSt });
        this.selectHotbarSlot(cSlot);
        this._audioCall('playClick');
        if (this.ui) this.ui.markInventoryDirty();
        return true;
      }
    }
    return false;
  };

  Game.prototype.swapOffhand = function () {
    if (!this.player || !this.player.inventory || this.isPreview) return false;
    var inv = this.player.inventory;
    if (typeof inv.swapOffhand !== 'function') return false;
    var ok = inv.swapOffhand(inv.selectedSlot);
    if (ok) {
      this._audioCall('playClick');
      if (this.ui) {
        this.ui.markInventoryDirty();
        var off = inv.getOffhand();
        if (typeof this.ui.showActionbar === 'function') {
          var offName = off && MC.Registry && typeof MC.Registry.getName === 'function'
            ? MC.Registry.getName(off.id)
            : (off ? ('Item #' + off.id) : 'Empty');
          this.ui.showActionbar('Offhand: ' + offName);
        }
      }
    }
    return ok;
  };

  Game.prototype._installExtendedCommands = function () {
    if (!MC.Commands || typeof MC.Commands.execute !== 'function' || MC.Commands._extendedInstalled) return;
    var origExec = MC.Commands.execute;
    var self = this;
    MC.Commands._extendedInstalled = true;

    function isSelector(tok) {
      return tok === '@p' || tok === '@s' || tok === '@a' || tok === '@r';
    }

    MC.Commands.execute = function (line, ctx) {
      var raw = String(line == null ? '' : line).trim();
      if (!raw || raw[0] !== '/') {
        return origExec.call(MC.Commands, line, ctx);
      }
      var context = ctx || self._getCommandContext();
      var game = context.game || self;
      var player = context.player || self.player;
      var world = context.world || self.world;
      var entities = context.entities || self.entities;
      var ui = context.ui || self.ui;

      var parts = raw.slice(1).trim().split(/\s+/);
      var cmd = (parts[0] || '').toLowerCase();
      var args = parts.slice(1);

      // 1. /kill [@s|@p|@e]
      if (cmd === 'kill') {
        var target = (args[0] || '@s').toLowerCase();
        if (target === '@e' && entities && Array.isArray(entities.mobs)) {
          var killed = 0;
          for (var mi = 0; mi < entities.mobs.length; mi++) {
            var m = entities.mobs[mi];
            if (m && !m.dead) {
              m.hp = 0;
              m.dead = true;
              killed++;
            }
          }
          return { ok: true, message: 'Killed ' + killed + ' entities.' };
        }
        if (player && !player.dead) {
          player.lastDamageSource = 'void';
          player.health = 0;
          player.dead = true;
          return { ok: true, message: 'Killed player.' };
        }
        return { ok: false, message: 'No living player to kill.' };
      }

      // 2. /clear [@p|@s]
      if (cmd === 'clear') {
        if (!player || !player.inventory) return { ok: false, message: 'No inventory available.' };
        player.inventory.clear();
        if (ui && typeof ui.markInventoryDirty === 'function') ui.markInventoryDirty();
        return { ok: true, message: 'Cleared player inventory.' };
      }

      // 3. /gamerule <rule> [true|false]
      if (cmd === 'gamerule') {
        var ruleName = args[0] || '';
        var rules = game.gamerules || (game.gamerules = {
          keepInventory: false, doDaylightCycle: true, doWeatherCycle: true, doMobSpawning: true
        });
        if (!ruleName) {
          var keys = Object.keys(rules);
          return { ok: true, message: 'Gamerules: ' + keys.map(function (k) { return k + '=' + rules[k]; }).join(', ') };
        }
        var canonical = null;
        var ruleKeys = Object.keys(rules);
        for (var rk = 0; rk < ruleKeys.length; rk++) {
          if (ruleKeys[rk].toLowerCase() === ruleName.toLowerCase()) {
            canonical = ruleKeys[rk];
            break;
          }
        }
        if (!canonical) {
          return { ok: false, message: 'Unknown gamerule "' + ruleName + '". Available: ' + ruleKeys.join(', ') };
        }
        if (args.length < 2) {
          return { ok: true, message: 'Gamerule ' + canonical + ' is currently ' + rules[canonical] + '.' };
        }
        var v = String(args[1]).toLowerCase();
        if (v !== 'true' && v !== 'false') {
          return { ok: false, message: 'Usage: /gamerule ' + canonical + ' <true|false>' };
        }
        rules[canonical] = (v === 'true');
        return { ok: true, message: 'Gamerule ' + canonical + ' is now set to: ' + rules[canonical] };
      }

      // 4. /summon <mob> -> alias for /spawn <mob>
      if (cmd === 'summon') {
        var mobArg = args[0] ? String(args[0]).replace(/^minecraft:/i, '') : '';
        return origExec.call(MC.Commands, '/spawn ' + mobArg, context);
      }

      // 5. /difficulty <peaceful|easy|normal|hard>
      if (cmd === 'difficulty') {
        var validDiff = ['peaceful', 'easy', 'normal', 'hard'];
        if (!args[0]) {
          return { ok: true, message: 'The difficulty is ' + (game.difficulty || 'normal') + '.' };
        }
        var d = String(args[0]).toLowerCase();
        if (d === '0') d = 'peaceful';
        else if (d === '1') d = 'easy';
        else if (d === '2') d = 'normal';
        else if (d === '3') d = 'hard';
        if (validDiff.indexOf(d) === -1) {
          return { ok: false, message: 'Usage: /difficulty <peaceful|easy|normal|hard>' };
        }
        game.difficulty = d;
        if (d === 'peaceful' && entities && Array.isArray(entities.mobs)) {
          for (var pi = 0; pi < entities.mobs.length; pi++) {
            if (entities.mobs[pi] && entities.mobs[pi].hostile) entities.mobs[pi].dead = true;
          }
        }
        return { ok: true, message: 'Difficulty set to ' + d + '.' };
      }

      // 6. /spawnpoint or /setworldspawn [x y z]
      if (cmd === 'spawnpoint' || cmd === 'setworldspawn') {
        if (!player) return { ok: false, message: 'No active player.' };
        var spArgs = isSelector(args[0]) ? args.slice(1) : args;
        var sx = spArgs.length >= 3 && isFinite(Number(spArgs[0])) ? Number(spArgs[0]) : player.x;
        var sy = spArgs.length >= 3 && isFinite(Number(spArgs[1])) ? Number(spArgs[1]) : player.y;
        var sz = spArgs.length >= 3 && isFinite(Number(spArgs[2])) ? Number(spArgs[2]) : player.z;
        var dim = (world && world.dimension) ? world.dimension : 'overworld';
        player.spawnPoint = { x: sx, y: sy, z: sz, dimension: dim };
        player.spawnPos = { x: sx, y: sy, z: sz };
        return { ok: true, message: 'Set spawn point to (' + Math.floor(sx) + ', ' + Math.floor(sy) + ', ' + Math.floor(sz) + ').' };
      }

      // 7. /weather thunder
      if (cmd === 'weather' && args[0] && String(args[0]).toLowerCase() === 'thunder') {
        game.weather = 'thunder';
        game.weatherTimer = 180;
        game._audioCall('playThunder');
        return { ok: true, message: 'Weather set to thunder.' };
      }

      // 8. /time add <ticks>
      if (cmd === 'time' && args[0] && String(args[0]).toLowerCase() === 'add' && args[1] !== undefined) {
        var ticks = Number(args[1]);
        if (!isFinite(ticks)) return { ok: false, message: 'Usage: /time add <ticks>' };
        var nextT = ((game.dayTime || 0) + (ticks / 24000)) % 1;
        if (nextT < 0) nextT += 1;
        game.dayTime = nextT;
        return { ok: true, message: 'Added ' + Math.round(ticks) + ' ticks to time.' };
      }

      // 9. /xp [add] [@s|@p] <amount>[L|levels]
      if (cmd === 'xp' && args.length >= 1) {
        var xpArgs = args.slice();
        if (xpArgs[0] && xpArgs[0].toLowerCase() === 'add') xpArgs.shift();
        if (xpArgs[0] && isSelector(xpArgs[0].toLowerCase())) xpArgs.shift();
        var rawAmt = xpArgs[0] || '';
        var isLevels = /l$/i.test(rawAmt) || (xpArgs[1] && /^levels?$/i.test(xpArgs[1]));
        var num = parseInt(rawAmt.replace(/l$/i, ''), 10);
        if (isFinite(num) && num > 0 && isLevels && player) {
          player.xpLevel = (player.xpLevel || 0) + num;
          game._audioCall('playLevelUp');
          return { ok: true, message: 'Gave ' + num + ' experience level(s) (Now Level ' + player.xpLevel + ').' };
        }
        if (isFinite(num) && num > 0) {
          return origExec.call(MC.Commands, '/xp ' + num, context);
        }
      }

      // 10. Strip Java target selectors (@p/@s/@a/@r) for /give, /gamemode, /tp, /effect
      if (cmd === 'give' || cmd === 'gamemode' || cmd === 'gm' || cmd === 'tp' || cmd === 'effect') {
        var cleanedArgs = [];
        for (var ci = 0; ci < args.length; ci++) {
          if (isSelector(String(args[ci]).toLowerCase())) continue;
          if (cmd === 'effect' && ci === 0 && String(args[ci]).toLowerCase() === 'give') continue;
          cleanedArgs.push(args[ci]);
        }
        if (cleanedArgs.length !== args.length) {
          return origExec.call(MC.Commands, '/' + cmd + ' ' + cleanedArgs.join(' '), context);
        }
      }

      return origExec.call(MC.Commands, line, context);
    };
  };

  Game.prototype._getCommandContext = function () {
    return {
      game: this,
      world: this.world,
      player: this.player,
      entities: this.entities,
      ui: this.ui,
      storage: this.storage,
      audio: this.audio,
      isPreview: Boolean(this.isPreview)
    };
  };

  Game.prototype.execCommand = function (line) {
    if (!MC.Commands || typeof MC.Commands.execute !== 'function') {
      return { ok: false, message: 'Commands module unavailable.' };
    }
    return MC.Commands.execute(line, this._getCommandContext());
  };

  // ==================== POINTER LOCK & INPUT EVENTS ====================
  Game.prototype._isReplayPlaying = function () {
    return Boolean(MC.Replays && typeof MC.Replays.isPlaying === 'function' && MC.Replays.isPlaying());
  };

  Game.prototype._clearIntentionalUnlockTimer = function () {
    if (this._intentionalUnlockTimer) {
      clearTimeout(this._intentionalUnlockTimer);
      this._intentionalUnlockTimer = 0;
    }
  };

  Game.prototype._requestPointerLockSafe = function () {
    if (this._isReplayPlaying()) return;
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
          } else if (self.ui && self.ui.screen === 'playing' && !self._isReplayPlaying()) {
            self.pauseGame();
          }
        } else {
          self._intentionalUnlock = false;
        }
      } else {
        self._lastPointerLockMs = performance.now();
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

    var flushSyncOnLeave = function () {
      if (self.isPreview || !self.world || !self.player || !self.currentWorldMeta) return;
      var payload = self._buildSavePayload(false);
      if (!payload) return;
      if (self.storage && typeof self.storage.saveWorldSync === 'function') {
        try { self.storage.saveWorldSync(payload); } catch (_) {}
      } else {
        self.saveCurrentWorld(false, false);
      }
    };
    window.addEventListener('beforeunload', flushSyncOnLeave);
    window.addEventListener('pagehide', flushSyncOnLeave);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') {
        flushSyncOnLeave();
      }
    });

    var isAnyOverlayOpen = function () {
      if (self.ui && typeof self.ui.isV4ModalOpen === 'function' && self.ui.isV4ModalOpen()) return true;
      if (MC.WorldMap && typeof MC.WorldMap.isOpen === 'function' && MC.WorldMap.isOpen()) return true;
      if (MC.Packs && typeof MC.Packs.isModalOpen === 'function' && MC.Packs.isModalOpen()) return true;
      if (MC.Advancements && typeof MC.Advancements.isOpen === 'function' && MC.Advancements.isOpen()) return true;
      if (MC.Presence && typeof MC.Presence.isOpen === 'function' && MC.Presence.isOpen()) return true;
      if (MC.Realms && typeof MC.Realms.isModalOpen === 'function' && MC.Realms.isModalOpen()) return true;
      if (MC.Snapshots && typeof MC.Snapshots.isModalOpen === 'function' && MC.Snapshots.isModalOpen()) return true;
      if (MC.Replays && typeof MC.Replays.isModalOpen === 'function' && MC.Replays.isModalOpen()) return true;
      return false;
    };

    // Canvas mouse controls
    this.canvas.addEventListener('contextmenu', function (e) {
      e.preventDefault();
    });

    this.canvas.addEventListener('mousedown', function (e) {
      self._preloadSfxOnce();
      if (self._isReplayPlaying()) return;
      if (self.ui.screen !== 'playing') return;
      if (isAnyOverlayOpen()) return;
      var curSettings = self._getSettings();
      self._audioCall('unlock');
      if (curSettings.musicEnabled) self._audioCall('startMusic');

      // Re-locking pointer must NOT trigger an accidental punch/mine or use action
      if (!self.pointerLocked) {
        self._requestPointerLockSafe();
        return;
      }
      if (performance.now() - (self._lastPointerLockMs || 0) < 120) {
        return;
      }

      if (e.button === 0) {
        self.mouseButtons.left = true;
        self._pendingAttackPress = true;
      } else if (e.button === 1) {
        e.preventDefault();
        self.pickTargetedBlock();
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
      if (self._isReplayPlaying()) return;
      if (self.ui.screen !== 'playing') return;
      if (isAnyOverlayOpen()) return;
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
      if (self._isReplayPlaying()) return;
      if (self.ui.screen !== 'playing' || !self.player || !self.player.inventory) return;
      if (isAnyOverlayOpen()) return;
      var delta = e.deltaY > 0 ? 1 : (e.deltaY < 0 ? -1 : 0);
      if (delta !== 0) {
        self.selectHotbarSlot(self.player.inventory.selectedSlot + delta);
      }
    }, { passive: true });

    // Keyboard controls
    window.addEventListener('pointerdown', function () {
      if (self.isPreview && !self._titleMusicStarted) {
        var st = self._getSettings();
        if (st.musicEnabled) {
          self._titleMusicStarted = true;
          self._audioCall('unlock');
          self._audioCall('startMusic');
        }
      }
    }, { passive: true });

    window.addEventListener('keydown', function (e) {
      self._preloadSfxOnce();
      if (self.isPreview && !self._titleMusicStarted) {
        var stK = self._getSettings();
        if (stK.musicEnabled) {
          self._titleMusicStarted = true;
          self._audioCall('unlock');
          self._audioCall('startMusic');
        }
      }
      var code = e.code;
      var activeEl = document.activeElement;
      var activeTag = activeEl ? activeEl.tagName : '';
      var typingInInput = activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT' || !!(activeEl && activeEl.isContentEditable);

      // Video-player keyboard controls during Replay Playback (suppresses gameplay Pause/Map/HUD hotkeys)
      if (self._isReplayPlaying()) {
        if (!typingInInput && MC.Replays && typeof MC.Replays.handleKeyDown === 'function') {
          var handledByReplay = MC.Replays.handleKeyDown(e);
          if (!handledByReplay) {
            var camModeNow = typeof MC.Replays.getCameraState === 'function' ? MC.Replays.getCameraState().mode : 'pov';
            if ((camModeNow === 'freecam' || camModeNow === 'orbit') &&
                (code === 'KeyW' || code === 'KeyA' || code === 'KeyS' || code === 'KeyD' ||
                 code === 'KeyE' || code === 'KeyQ' || code === 'ArrowUp' || code === 'ArrowDown' ||
                 code === 'ShiftLeft' || code === 'ShiftRight' || code === 'ControlLeft' || code === 'ControlRight')) {
              self.keys[code] = true;
            }
          }
        }
        return;
      }

      // Quick 1-6 selection while Emote Wheel is open
      if (!typingInInput && self.ui && self.ui._v4ModalActive === 'emote_wheel' && code >= 'Digit1' && code <= 'Digit6') {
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
      if (!typingInInput && code === 'F3' && self.ui.screen !== 'title') {
        e.preventDefault();
        self.ui.toggleF3();
        return;
      }

      // F5 Camera perspective cycle (prevent browser reload)
      if (code === 'F5') {
        e.preventDefault();
        if (!typingInInput && !isAnyOverlayOpen() && self.ui.screen === 'playing' && self.player) {
          self.cycleCameraMode();
        }
        return;
      }

      // Collaborative multiplayer sleep leave on Escape / Space
      if (self._mpSleeping && (code === 'Escape' || code === 'Space') && MC.MPCoopSync && typeof MC.MPCoopSync.leaveBed === 'function') {
        e.preventDefault();
        MC.MPCoopSync.leaveBed();
        return;
      }

      // Escape handling across screens
      if (code === 'Escape') {
        if (MC.Presence && typeof MC.Presence.isOpen === 'function' && MC.Presence.isOpen() && typeof MC.Presence.close === 'function') {
          e.preventDefault();
          MC.Presence.close();
          if (self.ui && self.ui.screen === 'playing') self._requestPointerLockSafe();
          return;
        }
        if (MC.Realms && typeof MC.Realms.isModalOpen === 'function' && MC.Realms.isModalOpen() && typeof MC.Realms.closeModal === 'function') {
          e.preventDefault();
          MC.Realms.closeModal();
          if (self.ui && self.ui.screen === 'playing') self._requestPointerLockSafe();
          return;
        }
        if (MC.Snapshots && typeof MC.Snapshots.isModalOpen === 'function' && MC.Snapshots.isModalOpen() && typeof MC.Snapshots.closeModal === 'function') {
          e.preventDefault();
          MC.Snapshots.closeModal();
          if (self.ui && self.ui.screen === 'playing') self._requestPointerLockSafe();
          return;
        }
        if (MC.Replays && typeof MC.Replays.isModalOpen === 'function' && MC.Replays.isModalOpen() && typeof MC.Replays.closeModal === 'function') {
          e.preventDefault();
          MC.Replays.closeModal();
          if (self.ui && self.ui.screen === 'playing') self._requestPointerLockSafe();
          return;
        }
        if (MC.WorldMap && typeof MC.WorldMap.isOpen === 'function' && MC.WorldMap.isOpen()) {
          e.preventDefault();
          MC.WorldMap.closeModal();
          if (self.ui && self.ui.screen === 'playing') self._requestPointerLockSafe();
          return;
        }
        if (MC.Packs && typeof MC.Packs.isModalOpen === 'function' && MC.Packs.isModalOpen()) {
          e.preventDefault();
          MC.Packs.closeModal();
          if (self.ui && self.ui.screen === 'playing') self._requestPointerLockSafe();
          return;
        }
        if (MC.Advancements && typeof MC.Advancements.isOpen === 'function' && MC.Advancements.isOpen()) {
          e.preventDefault();
          MC.Advancements.close();
          if (self.ui && self.ui.screen === 'playing') self._requestPointerLockSafe();
          return;
        }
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
          var ctrlEl = typeof document !== 'undefined' ? document.getElementById('pause-controls') : null;
          var setEl = typeof document !== 'undefined' ? document.getElementById('pause-settings') : null;
          if (ctrlEl && !ctrlEl.classList.contains('hidden') && typeof self.ui.showPauseSubView === 'function') {
            self.ui.showPauseSubView('settings');
            return;
          }
          if (setEl && !setEl.classList.contains('hidden') && typeof self.ui.showPauseSubView === 'function') {
            self.ui.showPauseSubView('main');
            return;
          }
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

      // L toggles Advancements screen (5-tab pannable MC.Advancements tree)
      if (code === 'KeyL') {
        if (MC.Advancements && typeof MC.Advancements.isOpen === 'function' && MC.Advancements.isOpen()) {
          e.preventDefault();
          MC.Advancements.close();
          if (self.ui && self.ui.screen === 'playing') self._requestPointerLockSafe();
          return;
        }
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

      // F9 toggles Replay Recording during gameplay
      if (code === 'F9' && !self.isPreview && self.ui.screen === 'playing') {
        e.preventDefault();
        self.toggleReplayRecording();
        return;
      }

      // World Map (M) toggles interactive world map in gameplay (Shift+M reserved for Voice Mute)
      if (code === 'KeyM' && !e.shiftKey && !self.isPreview && MC.WorldMap && typeof MC.WorldMap.openModal === 'function') {
        if (typeof MC.WorldMap.isOpen === 'function' && MC.WorldMap.isOpen()) {
          e.preventDefault();
          MC.WorldMap.closeModal();
          if (self.ui && self.ui.screen === 'playing') self._requestPointerLockSafe();
          return;
        }
        if (self.ui.screen === 'playing' && (!self.ui.isV4ModalOpen || !self.ui.isV4ModalOpen())) {
          e.preventDefault();
          self.openWorldMap();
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

      // Shift+M toggles Voice Chat Mute when Voice is enabled
      if (code === 'KeyM' && e.shiftKey && MC.Voice && typeof MC.Voice.toggleMute === 'function') {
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

      // Swap main hand with offhand (F)
      if (code === 'KeyF') {
        e.preventDefault();
        self.swapOffhand();
        return;
      }

      // Drop selected item (Q = 1, Ctrl+Q = full stack)
      if (code === 'KeyQ') {
        e.preventDefault();
        self.dropSelectedItem(!!(e.ctrlKey || e.metaKey));
        return;
      }

      // Double-tap W to Sprint
      if (code === 'KeyW' && !e.repeat && !self.keys.KeyW) {
        var nowW = performance.now();
        if (self._lastWKeyMs && (nowW - self._lastWKeyMs) < 300) {
          self._wSprintLatch = true;
        }
        self._lastWKeyMs = nowW;
      }

      if (code === 'Space') e.preventDefault();
      self.keys[code] = true;
    });

    window.addEventListener('keyup', function (e) {
      delete self.keys[e.code];
      if (e.code === 'KeyW') {
        self._wSprintLatch = false;
      }
      if (e.code === 'KeyV' && MC.Voice && typeof MC.Voice.setPushToTalkActive === 'function') {
        MC.Voice.setPushToTalkActive(false);
      }
    });
  };

  // ==================== MAIN LOOP ====================
  Game.prototype._loop = function (nowMs) {
    this._rafId = requestAnimationFrame(this._loopBound);

    var dt;
    if (this.framePacer) {
      var pace = this.framePacer.shouldRender(nowMs);
      if (!pace.shouldRender) return;
      dt = clamp(pace.dtSec > 0 ? pace.dtSec : 0, 0, 0.05);
      if (this.telemetry && pace.rawDeltaMs > 0) {
        this.telemetry.recordFrame(pace.rawDeltaMs);
      }
    } else {
      var rawDt = (nowMs - this._lastFrameMs) / 1000;
      this._lastFrameMs = nowMs;
      if (!(rawDt > 0)) return;
      dt = clamp(isFinite(rawDt) ? rawDt : 0.016, 0, 0.05);
    }

    this.timeSec += dt;
    this._fpsFrames++;
    this._fpsAccum += dt;
    if (this._fpsAccum >= 0.5) {
      this.fps = this.telemetry ? (this.telemetry.getStats().fps || (this._fpsFrames / this._fpsAccum)) : (this._fpsFrames / this._fpsAccum);
      this._fpsFrames = 0;
      this._fpsAccum = 0;
    }

    var settings = this._getSettings();

    if (this.isPreview && !this._isReplayPlaying()) {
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
      this.world.updateAround(this.previewCenter.x, this.previewCenter.z, rd, 8, this._onMeshReady, this._onChunkUnload);
    }

    this._audioCall('updateListener', camX, camY, camZ, yaw, pitch);
    this._audioCall('setAmbientState', {
      inTitle: true,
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

    // Dedicated clean Video-Player Theater Mode tick during Replay Playback:
    // freezes live player/world simulation, keeps gameplay HUD hidden, streams chunks around replay camera,
    // and renders pure 60fps interpolated POV / 3rd-Person / Orbit / Freecam footage without pointer lock.
    if (this._isReplayPlaying()) {
      var rpOverride = null;
      if (MC.Replays && typeof MC.Replays.tick === 'function') {
        try { rpOverride = MC.Replays.tick(this, dt); } catch (_) {}
      }
      if (rpOverride && rpOverride.active) {
        var rpCamPos = Array.isArray(rpOverride.camPos)
          ? rpOverride.camPos
          : (this.player ? [this.player.x, this.player.y + 1.62, this.player.z] : [0, 72, 0]);
        var rpYaw = typeof rpOverride.yaw === 'number' ? rpOverride.yaw : 0;
        var rpPitch = typeof rpOverride.pitch === 'number' ? rpOverride.pitch : 0;
        var rpFov = typeof rpOverride.fovDeg === 'number' ? rpOverride.fovDeg : settings.fovDeg;

        if (this.world) {
          var rpFps = this.telemetry ? (this.telemetry.getStats().fps || this.fps || 60) : (this.fps || 60);
          var rpSyncBudget = (MC.PerfHighFPS && typeof MC.PerfHighFPS.getDynamicSyncWorkBudgetMs === 'function')
            ? MC.PerfHighFPS.getDynamicSyncWorkBudgetMs(rpFps)
            : 3.0;
          this._updateWorldChunksWithWorker(rpCamPos[0], rpCamPos[2], rd, rpSyncBudget);
        }

        var rpUnderwater = 0;
        if (this.world && typeof this.world.getBlock === 'function' && MC.BLOCKS) {
          var rpEyeBlock = this.world.getBlock(Math.floor(rpCamPos[0]), Math.floor(rpCamPos[1]), Math.floor(rpCamPos[2]));
          if (rpEyeBlock === MC.BLOCKS.WATER) rpUnderwater = 1;
          else if (rpEyeBlock === MC.BLOCKS.LAVA) rpUnderwater = 2;
        }

        if (this.audio && typeof this.audio.updateListener === 'function') {
          this.audio.updateListener(rpCamPos[0], rpCamPos[1], rpCamPos[2], rpYaw, rpPitch);
        }

        var rpRemotePlayers = [];
        if (rpOverride.actor && rpOverride.showActor !== false) {
          rpRemotePlayers.push(rpOverride.actor);
        }
        var rpMobs = Array.isArray(rpOverride.mobs) ? rpOverride.mobs : [];
        var rpSkin = rpOverride.playerSkin || (rpOverride.actor && rpOverride.actor.skin) || settings.playerSkin || 'steve';

        if (this.renderer) {
          if (typeof this.renderer.setDynamicLight === 'function') {
            var rpHeldId = rpOverride.heldItem && rpOverride.heldItem.id ? rpOverride.heldItem.id : 0;
            var rpHeldInfo = (rpHeldId && MC.Registry && typeof MC.Registry.get === 'function') ? MC.Registry.get(rpHeldId) : null;
            var rpDynLight = (rpHeldInfo && rpHeldInfo.light > 0)
              ? { pos: rpCamPos, radius: Math.max(4, rpHeldInfo.light * 0.9), color: [1.0, 0.85, 0.55] }
              : null;
            this.renderer.setDynamicLight(rpDynLight);
          }
          this.renderer.render({
            camPos: rpCamPos,
            yaw: rpYaw,
            pitch: rpPitch,
            fovDeg: rpFov,
            timeSec: this.timeSec,
            dayTime: this.dayTime,
            dayCount: this.dayCount,
            renderDist: rd,
            dimension: this.dimension || 'overworld',
            weather: this.weather,
            underwater: rpUnderwater,
            bowCharge: rpOverride.bowCharge || 0,
            damageTilt: rpOverride.damageTilt || 0,
            portalAlpha: 0,
            darknessStrength: 0,
            sprinting: !!rpOverride.sprinting,
            gliding: !!rpOverride.gliding,
            nightVision: false,
            invisible: false,
            walkPhase: typeof rpOverride.walkPhase === 'number' ? rpOverride.walkPhase : 0,
            walkAmp: typeof rpOverride.walkAmp === 'number' ? rpOverride.walkAmp : 0,
            cameraMode: 0,
            isReplayCamera: true,
            player: null,
            playerSkin: rpSkin,
            remotePlayers: rpRemotePlayers,
            mobs: rpMobs,
            entities: null,
            world: this.world,
            targetBlock: null,
            crackStage: -1,
            boxes: [],
            heldItem: rpOverride.heldItem || null,
            offhandItem: rpOverride.offhandItem || null,
            particles: !!settings.particles,
            settings: {
              clouds: !!settings.clouds,
              smoothLighting: !!settings.smoothLighting,
              particles: !!settings.particles,
              viewBobbing: !!settings.viewBobbing,
              playerSkin: rpSkin
            }
          });
        }
        return;
      }
    }

    // Stream chunks around player even while modals are open (async MeshWorker + dynamic high-FPS budget)
    if (this.world && this.player) {
      var curFps = this.telemetry ? (this.telemetry.getStats().fps || this.fps || 60) : (this.fps || 60);
      var syncBudget = (MC.PerfHighFPS && typeof MC.PerfHighFPS.getDynamicSyncWorkBudgetMs === 'function')
        ? MC.PerfHighFPS.getDynamicSyncWorkBudgetMs(curFps)
        : 3.0;
      this._updateWorldChunksWithWorker(this.player.x, this.player.z, rd, syncBudget);
    }

    if (!isPaused && this.world && this.player) {
      // Advance 10-minute Minecraft-style day/night cycle (respecting gamerule doDaylightCycle)
      if (!this.gamerules || this.gamerules.doDaylightCycle !== false) {
        var nextDayTime = this.dayTime + dt / DAY_CYCLE_SEC;
        if (nextDayTime >= 1.0) {
          this.dayCount += Math.floor(nextDayTime);
          nextDayTime = nextDayTime % 1.0;
        }
        this.dayTime = nextDayTime;
      }

      // Weather cycle (respecting gamerule doWeatherCycle)
      if (!this.gamerules || this.gamerules.doWeatherCycle !== false) {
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
      }

      // Build input snapshot (zeroed when modal/chat/death open)
      var input = isInteractive ? {
        forward: !!(this.keys.KeyW || this.keys.ArrowUp),
        back: !!(this.keys.KeyS || this.keys.ArrowDown),
        left: !!(this.keys.KeyA || this.keys.ArrowLeft),
        right: !!(this.keys.KeyD || this.keys.ArrowRight),
        jump: !!this.keys.Space,
        crouch: !!(this.keys.ShiftLeft || this.keys.ShiftRight),
        sprint: !!(this.keys.ControlLeft || this.keys.ControlRight || this._wSprintLatch),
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
      if (this.world) this.world.weather = this.weather;
      if (typeof this.world.tick === 'function') {
        this.world.tick(dt, [this.player.x, this.player.y, this.player.z], this.entities, this.audio);
      }

      // Authentic Fire world simulation (spread, burnout, lava sparks, water/rain extinguish, ambience)
      var fireGameCtx = null;
      if (MC.Fire && this.world) {
        fireGameCtx = {
          weather: this.weather,
          gamerules: this.gamerules,
          player: this.player,
          entities: this.entities,
          audio: this.audio,
          onBlockChange: function (bx, by, bz, newId, meta) {
            var dim = (self.world && self.world.dimension) ? self.world.dimension : 'overworld';
            if (MC.Multiplayer && typeof MC.Multiplayer.sendBlockChange === 'function') {
              try { MC.Multiplayer.sendBlockChange(dim, bx, by, bz, newId, meta || 0); } catch (_) {}
            }
            if (MC.Realms && typeof MC.Realms.queueBlockEdit === 'function') {
              try {
                var rSess = typeof MC.Realms.getActiveSession === 'function' ? MC.Realms.getActiveSession() : null;
                if (rSess && rSess.active) MC.Realms.queueBlockEdit(dim, bx, by, bz, newId, meta || 0);
              } catch (_) {}
            }
          }
        };
        if (typeof MC.Fire.tickWorld === 'function') {
          MC.Fire.tickWorld(this.world, fireGameCtx, dt);
        }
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

      // Authentic Fire player burning (runs before death screen check)
      if (fireGameCtx && MC.Fire && typeof MC.Fire.tickPlayer === 'function') {
        MC.Fire.tickPlayer(this.world, fireGameCtx, this.player, dt);
      }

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

      // Splash sound + particles when entering water (walking or jumping in)
      if (this.player.inWater && !this._wasInWater && (this.player.vy < -0.5 || Math.hypot(this.player.vx || 0, this.player.vz || 0) > 0.4)) {
        this._audioCall('playSplash');
        if (this.entities && settings.particles && typeof this.entities.spawnSplash === 'function') {
          this.entities.spawnSplash(this.player.x, this.player.y + 0.5, this.player.z);
        }
      }
      this._wasInWater = !!this.player.inWater;

      // Check player death transition (authentic Java Edition death messages)
      if (this.player.dead && !this._wasDead) {
        this._wasDead = true;
        this._clearInputs();
        this._releasePointerLock();
        var src = String(this.player.lastDamageSource || '').toLowerCase();
        var cause = 'You were slain.';
        if (src === 'lava' || this.player.inLava) cause = 'You tried to swim in lava.';
        else if (src === 'fire') cause = 'You went up in flames.';
        else if (src === 'drown' || (this.player.headInWater && this.player.air <= 0)) cause = 'You drowned.';
        else if (src === 'fall') cause = 'You fell from a high place.';
        else if (src === 'starve') cause = 'You starved to death.';
        else if (src === 'void' || this.player.y < -10) cause = 'You fell out of the world.';
        else if (src === 'wither') cause = 'You withered away.';
        else if (src === 'explosion' || src === 'creeper') cause = 'You blew up.';
        else if (src === 'arrow') cause = 'You were shot by an arrow.';
        else if (src === 'magic') cause = 'You were killed by magic.';
        else if (src && src !== 'mob') {
          var niceMob = src.replace(/_/g, ' ').replace(/\b\w/g, function (c) { return c.toUpperCase(); });
          cause = 'You were slain by ' + niceMob + '.';
        }
        this.ui.showDeathScreen(cause, [this.player.x, this.player.y, this.player.z]);
      }

      // Tick Entities (mobs, drops, TNT, arrows, particles)
      if (this.entities) {
        if (!settings.particles && this.entities.particles && this.entities.particles.length > 0) {
          this.entities.particles.length = 0;
        }
        this._tickAmbientParticles(dt, settings);
        this.entities.update(dt, this.world, this.player, this.dayTime, this.audio);
        if (fireGameCtx && MC.Fire && typeof MC.Fire.tickMobs === 'function' && Array.isArray(this.entities.mobs)) {
          MC.Fire.tickMobs(this.world, fireGameCtx, this.entities.mobs, dt);
        }
        if (MC.MPEntitiesPvP && MC.Multiplayer && typeof MC.Multiplayer.isConnected === 'function' && MC.Multiplayer.isConnected() &&
            typeof MC.Multiplayer.isHost === 'function' && MC.Multiplayer.isHost() &&
            typeof MC.MPEntitiesPvP.buildEntitySnapshot === 'function' && typeof MC.Multiplayer.sendEntitySnapshot === 'function') {
          var entNowMs = Date.now();
          if (!this._mpLastEntitySnapMs || (entNowMs - this._mpLastEntitySnapMs) >= 120) {
            this._mpLastEntitySnapMs = entNowMs;
            var entSnap = MC.MPEntitiesPvP.buildEntitySnapshot(this.entities, {
              hostPlayer: this.player,
              remotePlayers: MC.Multiplayer.getRemotePlayers ? MC.Multiplayer.getRemotePlayers() : [],
              dimension: this.world ? (this.world.dimension || 'overworld') : 'overworld',
              now: entNowMs
            });
            if (entSnap) {
              MC.Multiplayer.sendEntitySnapshot(entSnap);
            }
          }
        }
      }

      // v4 Gameplay rewards, Sculk/Amethyst/Warden Darkness, Voice, Blueprints, MiniGames & Platform stats
      this._tickV4Gameplay(dt, preMineTb, preMineBid, preAliveMobs);

      // Auto-save every 30s (skip WebGL thumbnail capture so periodic autosave never hitches frames)
      this.autoSaveTimer += dt;
      if (this.autoSaveTimer >= AUTO_SAVE_INTERVAL) {
        this.autoSaveTimer = 0;
        this.saveCurrentWorld(false, false);
      }
    }

    // Tick Co-op world sync (clock, sleep, containers, drops, physics flush) & Multiplayer 25Hz/60fps sync
    if (this.world && this.player && MC.MPCoopSync && typeof MC.MPCoopSync.tick === 'function') {
      MC.MPCoopSync.tick(dt, this);
    }
    if (this.world && this.player && MC.Multiplayer && typeof MC.Multiplayer.tick === 'function') {
      MC.Multiplayer.tick(dt, this.player, this.world);
    }

    // Gather camera, lighting, boss, and spatial audio state
    var camPos = this.player ? this.player.getEyePosition() : [0, 64, 0];
    var ex = Math.floor(camPos[0]), ey = Math.floor(camPos[1]), ez = Math.floor(camPos[2]);
    var skyLight = (this.world && this.world.getSkyLight) ? this.world.getSkyLight(ex, ey, ez) : 15;
    var blockLight = (this.world && this.world.getBlockLight) ? this.world.getBlockLight(ex, ey, ez) : 0;
    var underwater = this.player ? this.player.getUnderwaterState() : 0;
    var boxes = this.entities
      ? (typeof this.entities.getRenderBoxes === 'function' ? this.entities.getRenderBoxes(this.world, Boolean(MC.Models)) : (this.entities.boxes || []))
      : [];
    if (MC.BlockPhysics && MC.BlockPhysics.defaultEngine && typeof MC.BlockPhysics.defaultEngine.getFallingBlockRenderBoxes === 'function') {
      var fallingBoxes = MC.BlockPhysics.defaultEngine.getFallingBlockRenderBoxes(this.world);
      if (fallingBoxes && fallingBoxes.length > 0) {
        boxes = boxes.concat(fallingBoxes);
      }
    }
    var heldItem = this.player ? this.player.getHeldItemState(this.world) : null;
    var activeDim = (this.world && this.world.dimension) ? this.world.dimension : 'overworld';
    var activeBoss = (MC.MPEntitiesPvP && typeof MC.MPEntitiesPvP.isGuestManaged === 'function' && MC.MPEntitiesPvP.isGuestManaged())
      ? MC.MPEntitiesPvP.getSyncedBossInfo(this.entities, camPos)
      : ((this.entities && typeof this.entities.getActiveBoss === 'function')
        ? this.entities.getActiveBoss(camPos)
        : null);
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
            rp.emote = rem.id;
            rp.activeEmote = {
              id: rem.id,
              elapsed: Math.max(0, this.timeSec - (rem.startedAt || 0)),
              duration: rem.duration || 2.8
            };
          } else if (rem) {
            delete this._remoteEmotes[rpid];
            rp.emote = null;
            rp.activeEmote = null;
          }
        }
      }
    }

    // Restore 1st-person camera automatically after an emote auto-preview finishes
    if (this._emotePrevCameraMode !== null && this._emotePrevCameraMode !== undefined && this.player && !this.player.activeEmote) {
      var prevCam = this._emotePrevCameraMode;
      this._emotePrevCameraMode = null;
      this.setCameraMode(prevCam, { silent: true });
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

    // Track active playtime and tick living atmosphere particles + animated XP orbs
    if (this.ui && this.ui.screen === 'playing') {
      this.playTimeSec = (this.playTimeSec || 0) + dt;
    }
    if (settings.particles !== false && MC.Atmosphere && MC.Atmosphere.particles && typeof MC.Atmosphere.particles.update === 'function') {
      MC.Atmosphere.particles.update(dt, this.world);
    }
    if (this.player && MC.CombatPolish && MC.CombatPolish.xpOrbs && typeof MC.CombatPolish.xpOrbs.update === 'function') {
      MC.CombatPolish.xpOrbs.update(dt, this.player, this.world, { audio: this.audio });
    }

    // Tick Replay recording / playback engine & gather camera override if playing a replay
    var replayOverride = null;
    if (MC.Replays && typeof MC.Replays.tick === 'function') {
      try { replayOverride = MC.Replays.tick(this, dt); } catch (_) {}
    }

    var renderCamPos = camPos;
    var renderYaw = this.player ? this.player.yaw : 0;
    var renderPitch = this.player ? this.player.pitch : 0;
    var renderFovDeg = settings.fovDeg;
    var renderCameraMode = this.player ? (this.player.cameraMode || 0) : 0;
    var renderRemotePlayers = remotePlayersV4;

    var isReplayCam = !!(replayOverride && replayOverride.active);
    if (isReplayCam) {
      if (Array.isArray(replayOverride.camPos)) renderCamPos = replayOverride.camPos;
      if (typeof replayOverride.yaw === 'number') renderYaw = replayOverride.yaw;
      if (typeof replayOverride.pitch === 'number') renderPitch = replayOverride.pitch;
      if (typeof replayOverride.fovDeg === 'number') renderFovDeg = replayOverride.fovDeg;
      renderCameraMode = 0;
      if (replayOverride.actor && replayOverride.showActor !== false) {
        renderRemotePlayers = Array.isArray(remotePlayersV4) ? remotePlayersV4.slice() : [];
        renderRemotePlayers.push(replayOverride.actor);
      }
    }

    // Render 3D Frame
    if (this.renderer) {
      this.renderer.render({
        camPos: renderCamPos,
        yaw: renderYaw,
        pitch: renderPitch,
        fovDeg: renderFovDeg,
        timeSec: this.timeSec,
        dayTime: this.dayTime,
        dayCount: this.dayCount,
        renderDist: rd,
        dimension: activeDim,
        weather: this.weather,
        underwater: underwater,
        bowCharge: bowCharge,
        damageTilt: damageTilt,
        portalAlpha: portalAlpha,
        darknessStrength: (this.player && typeof this.player.darknessStrength === 'number') ? this.player.darknessStrength : 0,
        sprinting: !isReplayCam && !!(this.player && this.player.sprinting),
        gliding: !!(this.player && this.player.gliding),
        nightVision: !!(this.player && typeof this.player.hasEffect === 'function' && this.player.hasEffect('night_vision')),
        invisible: !!(this.player && typeof this.player.hasEffect === 'function' && this.player.hasEffect('invisibility')),
        cameraMode: renderCameraMode,
        isReplayCamera: isReplayCam,
        player: this.player,
        playerSkin: settings.playerSkin || 'steve',
        remotePlayers: renderRemotePlayers,
        entities: this.entities,
        world: this.world,
        targetBlock: this.player ? this.player.targetBlock : null,
        crackStage: this.player ? this.player.crackStage : -1,
        boxes: boxes,
        heldItem: heldItem,
        offhandItem: (this.player && typeof this.player.getOffhandItemState === 'function') ? this.player.getOffhandItemState(this.world) : (heldItem && heldItem.offhand ? heldItem.offhand : null),
        particles: !!settings.particles,
        settings: {
          clouds: !!settings.clouds,
          smoothLighting: !!settings.smoothLighting,
          particles: !!settings.particles,
          viewBobbing: !isReplayCam && !!settings.viewBobbing,
          playerSkin: settings.playerSkin || 'steve'
        }
      });
    }

    // Update HUD, Boss Health Bar & Debug Overlay
    if (this.ui && this.player && this.world) {
      var biomeId = this.world.getBiome ? this.world.getBiome(ex, ez) : 2;
      if (MC.Atmosphere && MC.Atmosphere.Music && typeof MC.Atmosphere.Music.setBiome === 'function') {
        var bName = (MC.BIOME_NAMES && MC.BIOME_NAMES[biomeId]) ? MC.BIOME_NAMES[biomeId] : String(biomeId);
        MC.Atmosphere.Music.setBiome(bName);
        if (typeof MC.Atmosphere.Music.setDimension === 'function') {
          MC.Atmosphere.Music.setDimension(activeDim);
        }
      }
      var entStats = this.entities && this.entities.getStats ? this.entities.getStats() : null;
      var entTotal = entStats ? (entStats.mobs + entStats.drops + entStats.tnts + entStats.arrows + (entStats.xpOrbs || 0)) : 0;
      var tb = this.player.targetBlock;
      var tbId = tb ? this.world.getBlock(tb[0], tb[1], tb[2]) : 0;
      var cpHud = this.player.combatPolish || null;
      var atkCharge = (cpHud && typeof cpHud.getChargeProgress === 'function') ? cpHud.getChargeProgress() : 1.0;
      var cpHurtAlpha = (cpHud && typeof cpHud.getDamageCameraState === 'function') ? (cpHud.getDamageCameraState().hurtTintAlpha || 0) : 0;

      if (typeof this.ui.updateBossBar === 'function') {
        this.ui.updateBossBar(activeBoss);
      }
      if (typeof this.ui.tickToasts === 'function') {
        this.ui.tickToasts(dt);
      }
      if (typeof this.ui.updateStatusEffects === 'function') {
        this.ui.updateStatusEffects(this.player);
      }

      if (this.telemetry && this.renderer && this.renderer.lastChunkStats) {
        var cs = this.renderer.lastChunkStats;
        var pendingUps = (this.chunkBudgeter && typeof this.chunkBudgeter.getPendingCount === 'function')
          ? this.chunkBudgeter.getPendingCount()
          : 0;
        this.telemetry.setChunkStats(cs.visible, cs.culled, cs.total, pendingUps);
      }
      var perfStats = this.telemetry ? this.telemetry.getStats() : null;
      var perfF3Line = this.telemetry ? this.telemetry.formatF3Line() : '';

      this.ui.updateHUD(dt, {
        fps: perfStats ? (perfStats.fps || this.fps) : this.fps,
        telemetry: perfStats,
        perfF3Line: perfF3Line,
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
        attackCharge: atkCharge,
        isBlocking: !!this.player.isBlocking,
        eatingTimer: this.player.eatingTimer || 0,
        ridingBoat: !!this.player.ridingBoat,
        ridingMinecart: !!this.player.ridingMinecart,
        effects: this.player.effects || {},
        portalAlpha: portalAlpha,
        sleepAlpha: sleepAlpha,
        airFraction: this.player.maxAir > 0 ? (this.player.air / this.player.maxAir) : 1,
        underwater: underwater,
        damageFlash: Math.max(this.player.hurtFlash || 0, cpHurtAlpha),
        hotbarSlots: this.player.inventory ? this.player.inventory.slots : [],
        offhandSlot: (this.player.inventory && typeof this.player.inventory.getOffhand === 'function')
          ? this.player.inventory.getOffhand()
          : (this.player.inventory ? this.player.inventory.offhand : null),
        onFire: !!(this.player.inFire || (this.player.burnTimer && this.player.burnTimer > 0)),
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
    if (MC.Platform && typeof MC.Platform.onAuthChange === 'function') {
      MC.Platform.onAuthChange(function (user) {
        self._hydrateCosmeticsFromUser(user);
        self._syncLocalCosmetics(false);
        if (self.ui && typeof self.ui.refreshAccountBadge === 'function') {
          self.ui.refreshAccountBadge();
        }
        if (user && MC.CloudWorlds && typeof MC.CloudWorlds.syncAllLocalToCloud === 'function') {
          Promise.resolve(MC.CloudWorlds.syncAllLocalToCloud()).then(function () {
            if (self.ui && typeof self.ui.refreshWorldList === 'function') self.ui.refreshWorldList();
          }).catch(function () {
            if (self.ui && typeof self.ui.refreshWorldList === 'function') self.ui.refreshWorldList();
          });
        } else if (self.ui && typeof self.ui.refreshWorldList === 'function') {
          self.ui.refreshWorldList();
        }
      });
    }
    if (MC.Platform && typeof MC.Platform.init === 'function') {
      try {
        this._platformInitPromise = Promise.resolve(MC.Platform.init()).catch(function () { return null; });
      } catch (_) {
        this._platformInitPromise = Promise.resolve(null);
      }
    } else {
      this._platformInitPromise = Promise.resolve(null);
    }

    // 2. 3D Proximity Voice Chat
    if (MC.Voice && typeof MC.Voice.init === 'function') {
      try { MC.Voice.init(); } catch (_) {}
    }

    // 3. Background Chunk Mesh Web Worker Pool (scaled to CPU cores via MC.PerfHighFPS)
    if (MC.MeshWorker && typeof MC.MeshWorker.init === 'function') {
      var workerCount = (MC.PerfHighFPS && typeof MC.PerfHighFPS.getRecommendedWorkerCount === 'function')
        ? MC.PerfHighFPS.getRecommendedWorkerCount()
        : 2;
      try { MC.MeshWorker.init(MC.BLOCK_DEFS || MC.BLOCK_DATA || null, { workerCount: workerCount }); } catch (_) {}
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

    // 6. Shared Realms (Persistent Worlds + Host Lease Handoff)
    if (MC.Realms && typeof MC.Realms.configure === 'function') {
      MC.Realms.configure({
        onLoadRealmWorld: function (realm, decodedSnapshot) {
          var baseRec = (decodedSnapshot && typeof decodedSnapshot === 'object')
            ? Object.assign({}, decodedSnapshot)
            : {};
          baseRec.id = 'realm_' + String((realm && realm.id) || 'world').replace(/[^a-z0-9_-]+/gi, '_');
          baseRec.name = (realm && realm.name) || baseRec.name || 'Shared Realm';
          if (realm && realm.seed != null && baseRec.seed == null) baseRec.seed = realm.seed;
          if (realm && realm.worldMode && !baseRec.worldMode) baseRec.worldMode = realm.worldMode;
          var realmGameMode = (realm && (realm.gameMode || realm.mode)) || '';
          if (realmGameMode && !baseRec.gameMode) {
            baseRec.gameMode = (realmGameMode === 'creative') ? 'creative' : 'survival';
          }
          self.activeRealm = realm || null;
          self._startWorldInternal(baseRec, !decodedSnapshot);
          if (MC.Presence && typeof MC.Presence.sendHeartbeat === 'function') {
            try { MC.Presence.sendHeartbeat(); } catch (_) {}
          }
        },
        onApplyDelta: function (op) {
          if (!op || op.type !== 'block' || !self.world || self.isPreview) return;
          var targetDim = op.dim || op.dimension || 'overworld';
          if (targetDim !== (self.world.dimension || 'overworld')) return;
          var meta = (typeof op.meta === 'number') ? (op.meta & 255) : 0;
          if (meta !== 0) {
            self.world.setBlock(op.x, op.y, op.z, op.id, meta, { recordMod: true });
          } else {
            self.world.setBlock(op.x, op.y, op.z, op.id, { recordMod: true, meta: 0 });
          }
          if (MC.WorldMap && typeof MC.WorldMap.markChunkDirty === 'function') {
            try { MC.WorldMap.markChunkDirty(Math.floor(op.x) >> 4, Math.floor(op.z) >> 4); } catch (_) {}
          }
        },
        getWorldSnapshot: function () {
          return self._buildSavePayload();
        },
        onPlayRealm: function (realmOrRes) {
          var realm = (realmOrRes && realmOrRes.realm) ? realmOrRes.realm : realmOrRes;
          self.activeRealm = realm || null;
          if (self.ui && realm && realm.name) {
            self.ui.showToast('Entered Realm "' + realm.name + '"');
          }
          if (MC.Presence && typeof MC.Presence.sendHeartbeat === 'function') {
            try { MC.Presence.sendHeartbeat(); } catch (_) {}
          }
        }
      });
      if (typeof MC.Realms.onHandoff === 'function') {
        MC.Realms.onHandoff(function (evt) {
          if (!evt || !self.ui) return;
          if (evt.type === 'promoted') {
            self.ui.showToast('Realm host handoff: you are now hosting this Realm!');
          } else if (evt.type === 'host_changed') {
            var hName = (evt.host && evt.host.hostName) ? evt.host.hostName : 'a Realm member';
            self.ui.showToast('Realm host handoff: now connected to ' + hName);
          }
        });
      }
    }

    // 7. Time-Travel Snapshots & Read-Only Visit Links
    if (MC.Snapshots) {
      if (typeof MC.Snapshots.configure === 'function') {
        MC.Snapshots.configure({
          getGame: function () { return self; }
        });
      }
      if (typeof MC.Snapshots.startAutoSnapshots === 'function') {
        try { MC.Snapshots.startAutoSnapshots({ intervalMs: 300000, minGapMs: 600000 }); } catch (_) {}
      }
    }

    // 8. Live Presence & 1-Click Friend Invites
    if (MC.Presence && typeof MC.Presence.init === 'function') {
      try {
        MC.Presence.init({
          game: self,
          onJoinInvite: function (invite) {
            if (!invite) return;
            var targetType = String(
              invite.joinType || invite.join_type || invite.targetType || (invite.realmId ? 'realm' : 'room')
            ).trim().toLowerCase();
            var targetId = String(
              invite.joinTarget || invite.join_target || invite.targetId || invite.roomCode || invite.realmId || ''
            ).trim();
            if (!targetId) {
              if (self.ui) self.ui.showToast('Invite target is missing or expired.');
              return;
            }
            self._closeAllMenusForJoin();
            if (targetType === 'realm' && MC.Realms && typeof MC.Realms.enterRealm === 'function') {
              MC.Realms.enterRealm(targetId).then(function (res) {
                if (res && res.ok) {
                  var rObj = res.realm || res;
                  self.activeRealm = rObj;
                  if (typeof self._enterRealmSession === 'function') {
                    self._enterRealmSession(rObj);
                  }
                  if (self.ui && rObj && rObj.name) {
                    self.ui.showToast('Entered Realm "' + rObj.name + '"');
                  }
                } else if (self.ui) {
                  self.ui.showToast((res && res.error) || 'Could not enter Realm.');
                }
              }).catch(function () {
                if (self.ui) self.ui.showToast('Could not enter Realm.');
              });
            } else if (targetType === 'visit' && MC.Snapshots && typeof MC.Snapshots.openVisitToken === 'function') {
              MC.Snapshots.openVisitToken(targetId, self);
            } else {
              self.joinOnlineRoom(targetId);
            }
          },
          onQuickReply: function (senderUsername, dmOrText) {
            var target = (typeof senderUsername === 'string' && senderUsername.trim())
              ? senderUsername.trim()
              : (senderUsername && (senderUsername.fromUsername || senderUsername.senderUsername)) ||
                (dmOrText && typeof dmOrText === 'object' && (dmOrText.senderUsername || dmOrText.fromUsername)) || '';
            var explicitText = (typeof dmOrText === 'string' && dmOrText.trim()) ? dmOrText.trim() : '';
            if (explicitText && target && MC.Messaging && typeof MC.Messaging.sendDirect === 'function') {
              Promise.resolve(MC.Messaging.sendDirect(target, explicitText)).then(function (res) {
                if (self.ui) {
                  self.ui.showToast(res && res.ok ? ('Reply sent to ' + target + '.') : ((res && res.error) || 'Could not send reply.'));
                }
              }).catch(function () {
                if (self.ui) self.ui.showToast('Could not send reply.');
              });
              return;
            }
            if (typeof self.openOnlineHub === 'function') {
              self.openOnlineHub('messages', target ? { messageTarget: target } : undefined);
            } else if (self.ui && typeof self.ui.openOnlineHub === 'function') {
              self.ui.openOnlineHub('messages', target ? { messageTarget: target } : undefined);
            }
          }
        });
      } catch (_) {}
    }

    // 9. Resource Pack & Schematic Registry (restore saved resource pack once renderer is ready)
    if (MC.Packs && typeof MC.Packs.restoreSavedPack === 'function') {
      try { MC.Packs.restoreSavedPack(self); } catch (_) {}
    }
  };

  Game.prototype._preloadSfxOnce = function () {
    if (this._sfxPreloaded) return;
    this._sfxPreloaded = true;
    if (MC.Audio && typeof MC.Audio.preloadSfx === 'function') {
      try { MC.Audio.preloadSfx(); } catch (_) {}
    }
  };

  Game.prototype._cleanRoomUrlParams = function () {
    if (typeof window === 'undefined' || !window.history || typeof window.history.replaceState !== 'function' || typeof location === 'undefined') {
      return;
    }
    try {
      var u = new URL(location.href);
      var changed = false;
      if (u.searchParams.has('room')) { u.searchParams.delete('room'); changed = true; }
      if (u.searchParams.has('join')) { u.searchParams.delete('join'); changed = true; }
      if (u.hash && /(?:^|[#&])(room|join)=/i.test(u.hash)) {
        var rawHash = u.hash.replace(/^#/, '');
        var kept = rawHash.split('&').filter(function (part) {
          return part && !/^(room|join)=/i.test(part);
        });
        u.hash = kept.length ? ('#' + kept.join('&')) : '';
        changed = true;
      }
      if (changed) {
        var cleanPath = u.pathname + (u.search ? u.search : '') + (u.hash ? u.hash : '');
        window.history.replaceState(null, '', cleanPath || '/');
      }
    } catch (_) {}
  };

  Game.prototype._applyStartupUrlParams = function () {
    // Handle ?visit=<token> spectator links and ?replay=<id> shared replays
    if (MC.Snapshots && typeof MC.Snapshots.initFromUrl === 'function') {
      try { MC.Snapshots.initFromUrl(this); } catch (_) {}
    }
    if (MC.Replays && typeof MC.Replays.checkUrlForReplay === 'function') {
      try { MC.Replays.checkUrlForReplay(this); } catch (_) {}
    }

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
      var targetCode = String(params.room).trim().toUpperCase();
      if (this.ui) {
        this.ui.showToast('Joining room ' + targetCode + '...');
        if (typeof this.ui.showActionbar === 'function') {
          this.ui.showActionbar('Joining room ' + targetCode + '...');
        }
      }
      var authReady = this._platformInitPromise || Promise.resolve(null);
      Promise.race([
        authReady.catch(function () { return null; }),
        new Promise(function (resolve) { setTimeout(resolve, 1500); })
      ]).then(function () {
        return self.joinOnlineRoom(targetCode, { fromInviteLink: true });
      }).then(function () {
        self._cleanRoomUrlParams();
      }).catch(function () {
        self._cleanRoomUrlParams();
      });
    }
  };

  Game.prototype._updateWorldChunksWithWorker = function (px, pz, renderDist, budgetMs) {
    if (!this.world) return;
    var self = this;
    var useWorker = !!(MC.MeshWorker && typeof MC.MeshWorker.isAvailable === 'function' && MC.MeshWorker.isAvailable() && typeof MC.MeshWorker.requestMesh === 'function');

    if (useWorker && this.world.chunks && typeof this.world.chunks.forEach === 'function') {
      var pcx = Math.floor(px) >> 4;
      var pcz = Math.floor(pz) >> 4;
      var queued = this._meshQueueBuf || (this._meshQueueBuf = []);
      queued.length = 0;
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

      var slotsLeft = Math.max(0, 12 - (this._workerInFlight ? this._workerInFlight.size : 0));
      if (queued.length > 0 && slotsLeft > 0) {
        queued.sort(function (a, b) { return a.d2 - b.d2; });
        var maxDispatch = Math.min(queued.length, Math.min(8, slotsLeft));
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
              if (self.chunkBudgeter && typeof self.chunkBudgeter.enqueueUpload === 'function') {
                self.chunkBudgeter.enqueueUpload(key, mesh, item.d2, false);
              } else {
                self._handleMeshReady(key, mesh);
              }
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
      queued.length = 0;
    }

    // Flush budgeted GPU chunk mesh uploads without stalling high-refresh frames
    if (this.chunkBudgeter && typeof this.chunkBudgeter.flushUploads === 'function') {
      var uploadFps = this.telemetry ? (this.telemetry.getStats().fps || this.fps || 60) : (this.fps || 60);
      this.chunkBudgeter.flushUploads(this._onMeshReady, { currentFps: uploadFps });
    }

    // Standard chunk unloading, urgent sync remesh, generation, lighting & worker-deferred non-urgent meshing
    this.world.updateAround(px, pz, renderDist, budgetMs, this._onMeshReady, this._onChunkUnload, useWorker);
  };

  Game.prototype._hydrateCosmeticsFromUser = function (user) {
    if (!user || !user.id) {
      this._lastHydratedUserId = null;
      return;
    }
    if (this._lastHydratedUserId === user.id) return;
    this._lastHydratedUserId = user.id;
    this._hydratingProfile = true;
    try {
      if (user.shop && typeof user.shop === 'object' && MC.Shop && typeof MC.Shop.hydrateState === 'function') {
        MC.Shop.hydrateState(user.shop);
      } else if (user.cosmetics && typeof user.cosmetics === 'object' && MC.Shop && typeof MC.Shop.hydrateState === 'function' && typeof MC.Shop.serializeState === 'function') {
        var curShop = MC.Shop.serializeState();
        var mergedOwned = Array.isArray(curShop.owned) ? curShop.owned.slice() : [];
        ['cape', 'hat', 'trail', 'skin'].forEach(function (slot) {
          var v = user.cosmetics[slot];
          if (typeof v === 'string' && v && mergedOwned.indexOf(v) === -1) mergedOwned.push(v);
        });
        if (Array.isArray(user.cosmetics.emoteWheel)) {
          user.cosmetics.emoteWheel.forEach(function (em) {
            if (typeof em === 'string' && em && mergedOwned.indexOf(em) === -1) mergedOwned.push(em);
          });
        }
        curShop.owned = mergedOwned;
        curShop.equipped = Object.assign({}, curShop.equipped || {}, user.cosmetics);
        if (typeof user.coins === 'number' && isFinite(user.coins) && user.coins > (curShop.coins || 0)) {
          curShop.coins = user.coins;
        }
        MC.Shop.hydrateState(curShop);
      }
      if (user.avatarSkin && typeof user.avatarSkin === 'string' && MC.SkinStudio && typeof MC.SkinStudio.setSkin === 'function') {
        MC.SkinStudio.setSkin(user.avatarSkin);
      }
    } catch (_) {}
    this._hydratingProfile = false;
  };

  Game.prototype._syncLocalCosmetics = function (broadcast) {
    var pixels = null;
    var activeSkin = null;
    if (MC.SkinStudio && typeof MC.SkinStudio.getActiveSkin === 'function') {
      try {
        activeSkin = MC.SkinStudio.getActiveSkin();
        pixels = activeSkin ? activeSkin.pixels : null;
      } catch (_) {}
    } else if (MC.SkinStudio && typeof MC.SkinStudio.getActivePixels === 'function') {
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
    if (this.player) {
      if (netCosmetics) this.player.cosmetics = netCosmetics;
      if (activeSkin && activeSkin.armModel) this.player.armModel = activeSkin.armModel;
      if (activeSkin && activeSkin.id) {
        this.player.skin = activeSkin.id;
        this.player.playerSkin = activeSkin.id;
      }
    }

    if (this.ui) {
      if (typeof this.ui.refreshAccountBadge === 'function') {
        try { this.ui.refreshAccountBadge(); } catch (_) {}
      }
      if (typeof this.ui.markInventoryDirty === 'function') {
        try { this.ui.markInventoryDirty(); } catch (_) {}
      }
    }

    if (broadcast && !this._hydratingProfile) {
      var skinPayload = null;
      if (MC.SkinStudio && typeof MC.SkinStudio.exportCompactJSON === 'function') {
        try {
          skinPayload = MC.SkinStudio.exportCompactJSON(pixels || undefined, activeSkin ? {
            id: activeSkin.id,
            name: activeSkin.name,
            armModel: activeSkin.armModel || 'classic'
          } : undefined);
        } catch (_) {}
      }
      if (MC.Multiplayer && typeof MC.Multiplayer.broadcastCosmetics === 'function') {
        try {
          MC.Multiplayer.broadcastCosmetics(skinPayload || (this.settings && this.settings.playerSkin) || 'steve', netCosmetics || {});
        } catch (_) {}
      }
      if (MC.Platform && typeof MC.Platform.getUser === 'function' && MC.Platform.getUser() && typeof MC.Platform.syncProfile === 'function') {
        try {
          var patch = { cosmetics: netCosmetics || {} };
          if (skinPayload) patch.avatarSkin = skinPayload;
          if (MC.Shop && typeof MC.Shop.getBalance === 'function') patch.coins = MC.Shop.getBalance();
          if (MC.Shop && typeof MC.Shop.serializeState === 'function') patch.shop = MC.Shop.serializeState();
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
      this._audioCall('playClick');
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
      this.player.darknessStrength = (MC.PerfHighFPS && typeof MC.PerfHighFPS.expDamp === 'function')
        ? MC.PerfHighFPS.expDamp(this.player.darknessStrength, darkTarget, lerpRate, dt)
        : (this.player.darknessStrength + (darkTarget - this.player.darknessStrength) * (1.0 - Math.exp(-lerpRate * dt)));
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

    // 9. Periodic Platform Stats & Heartbeat sync (every 45s when signed in — send incremental deltas only on change,
    // and skip duplicate Platform heartbeat when MC.Presence is already running!)
    this._platformSyncTimer += dt;
    if (this._platformSyncTimer >= 45) {
      this._platformSyncTimer = 0;
      if (MC.Platform && typeof MC.Platform.getUser === 'function' && MC.Platform.getUser()) {
        if (typeof MC.Platform.submitStats === 'function') {
          var fl = this._statsFlushed || (this._statsFlushed = { blocksMined: 0, mobsKilled: 0, bossesKilled: 0, advancements: -1, coins: -1 });
          var dBlocks = Math.max(0, (this._statsCounters.blocksMined || 0) - (fl.blocksMined || 0));
          var dMobs = Math.max(0, (this._statsCounters.mobsKilled || 0) - (fl.mobsKilled || 0));
          var dBosses = Math.max(0, (this._statsCounters.bossesKilled || 0) - (fl.bossesKilled || 0));
          var advCount = (MC.Advancements && typeof MC.Advancements.getUnlockedCount === 'function') ? MC.Advancements.getUnlockedCount() : 0;
          var coinsBal = (MC.Shop && typeof MC.Shop.getCoins === 'function') ? MC.Shop.getCoins() : 0;
          var metaChanged = (advCount !== fl.advancements && advCount > 0) || (coinsBal !== fl.coins && coinsBal > 0);
          if (dBlocks > 0 || dMobs > 0 || dBosses > 0 || metaChanged) {
            var prevAdv = fl.advancements;
            var prevCoins = fl.coins;
            fl.blocksMined = (fl.blocksMined || 0) + dBlocks;
            fl.mobsKilled = (fl.mobsKilled || 0) + dMobs;
            fl.bossesKilled = (fl.bossesKilled || 0) + dBosses;
            fl.advancements = advCount;
            fl.coins = coinsBal;
            var statsSelf = this;
            try {
              Promise.resolve(MC.Platform.submitStats({
                mode: 'delta',
                blocksMined: dBlocks,
                mobsSlain: dMobs,
                bossesDefeated: dBosses,
                advancements: advCount,
                coins: coinsBal
              })).then(function (r) {
                if (!r || !r.ok) {
                  statsSelf._statsFlushed.blocksMined -= dBlocks;
                  statsSelf._statsFlushed.mobsKilled -= dMobs;
                  statsSelf._statsFlushed.bossesKilled -= dBosses;
                  statsSelf._statsFlushed.advancements = prevAdv;
                  statsSelf._statsFlushed.coins = prevCoins;
                }
              }).catch(function () {
                statsSelf._statsFlushed.blocksMined -= dBlocks;
                statsSelf._statsFlushed.mobsKilled -= dMobs;
                statsSelf._statsFlushed.bossesKilled -= dBosses;
                statsSelf._statsFlushed.advancements = prevAdv;
                statsSelf._statsFlushed.coins = prevCoins;
              });
            } catch (_) {}
          }
        }
        var presenceRunning = Boolean(
          MC.Presence && typeof MC.Presence.getState === 'function' && MC.Presence.getState().running
        );
        if (!presenceRunning && typeof MC.Platform.heartbeat === 'function') {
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
      if (st && st.connected && st.playerName && st.playerName !== 'Player') return st.playerName;
    }
    if (this._guestName) return this._guestName;
    try {
      if (typeof localStorage !== 'undefined') {
        var saved = localStorage.getItem('openvoxel_guest_name');
        if (saved && /^Guest_[A-Z0-9]{4}$/.test(saved)) {
          this._guestName = saved;
          return saved;
        }
      }
    } catch (_) {}
    var chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    var suffix = '';
    for (var i = 0; i < 4; i++) {
      suffix += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    var generated = 'Guest_' + suffix;
    this._guestName = generated;
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem('openvoxel_guest_name', generated);
    } catch (_) {}
    return generated;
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

  Game.prototype.openOnlineHub = function (tab, opts) {
    this._clearInputs();
    this._releasePointerLock();
    if (this.ui && typeof this.ui.openOnlineHub === 'function') {
      this.ui.openOnlineHub(tab || 'play', opts);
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
      if ((this.player.cameraMode || 0) === 0) {
        this._emotePrevCameraMode = 0;
        this.setCameraMode(2, { fromEmote: true, silent: true });
      }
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
    if (this.ui && typeof this.ui.addChatMessage === 'function') {
      this.ui.addChatMessage('* ' + this._getLocalPlayerName() + ' performed ' + label, 'sys');
    }
  };

  Game.prototype._closeAllMenusForJoin = function () {
    if (this.ui) {
      if (typeof this.ui.closeV4Modal === 'function' && this.ui.isV4ModalOpen && this.ui.isV4ModalOpen()) {
        this.ui.closeV4Modal({ suppressResume: true, skipRestoreScreen: true });
      }
      if (typeof this.ui.closeAccountModal === 'function') this.ui.closeAccountModal();
      if (typeof this.ui.closeSingleplayer === 'function') this.ui.closeSingleplayer();
      if (this.ui.screen === 'modal' && typeof this.ui.closeModal === 'function') {
        this.ui.closeModal({ suppressResume: true });
      }
    }
    if (MC.Realms && typeof MC.Realms.isModalOpen === 'function' && MC.Realms.isModalOpen()) {
      try { MC.Realms.closeModal(); } catch (_) {}
    }
    if (MC.Presence && typeof MC.Presence.closeInviteModal === 'function') {
      try { MC.Presence.closeInviteModal(); } catch (_) {}
    }
  };

  Game.prototype.hostOnlineRoom = function (opts) {
    var self = this;
    var o = opts && typeof opts === 'object' ? opts : {};
    var minigameModes = { spleef: true, build_battle: true, skywars: true };
    var terrainModes = { default: true, superflat: true, flat: true, skyblock: true, amplified: true, large_biomes: true, islands: true };

    var rawGameMode = o.gameMode || (o.mode && !terrainModes[o.mode] ? o.mode : null) ||
      (o.worldMode && !terrainModes[o.worldMode] ? o.worldMode : null);
    var requestedMinigame = minigameModes[o.minigame] ? o.minigame : (minigameModes[rawGameMode] ? rawGameMode : '');
    var targetGameMode = (rawGameMode === 'creative' || requestedMinigame === 'build_battle') ? 'creative' : 'survival';

    var rawWorldType = o.worldType || (terrainModes[o.worldMode] ? o.worldMode : null);
    var hasPlayableWorld = Boolean(!this.isPreview && this.world && this.player);
    var useCurrent = Boolean(hasPlayableWorld && (o.useCurrentWorld || !o.forceNewWorld));
    var targetWorldMode = useCurrent
      ? ((this.world && this.world.worldMode) || 'default')
      : ((MC.WorldModes && typeof MC.WorldModes.normalizeMode === 'function')
        ? MC.WorldModes.normalizeMode(rawWorldType || 'default')
        : (rawWorldType || 'default'));

    var ensureWorld = !useCurrent
      ? this.startQuickWorld(targetGameMode, o.seed != null ? o.seed : undefined, targetWorldMode, o.worldName)
      : Promise.resolve();

    return ensureWorld.then(function () {
      if (self.isPreview || !self.world || !self.player) {
        self._startWorldInternal({
          id: 'world_' + Date.now().toString(36),
          name: o.worldName || (targetGameMode === 'creative' ? 'Creative World' : 'Survival World'),
          seed: o.seed != null ? o.seed : (Math.floor(Math.random() * 2147483646) + 1),
          gameMode: targetGameMode,
          worldMode: targetWorldMode
        }, true);
      }
      if (!MC.Multiplayer || typeof MC.Multiplayer.hostOnlineRoom !== 'function') {
        if (self.ui) self.ui.showToast('Online multiplayer module unavailable.');
        return null;
      }
      var hostPlayerName = self._getLocalPlayerName();
      var rawVis = String(o.visibility || '').trim().toLowerCase();
      var visibility = (rawVis === 'public' || rawVis === 'friends' || rawVis === 'private')
        ? rawVis
        : (o.isPublic === false ? 'private' : 'public');
      var canonicalSeed = (self.world && MC.Noise && typeof MC.Noise.normalizeSeed === 'function')
        ? MC.Noise.normalizeSeed(self.world.seed)
        : (self.world ? (self.world.seed | 0) : 1337);
      var actualWorldMode = (self.world && self.world.worldMode) || targetWorldMode || 'default';
      var actualGameMode = (self.player && self.player.gameMode) || targetGameMode || 'survival';
      var spawn = self.player
        ? { x: Number(self.player.x) || 0, y: Number(self.player.y) || 72, z: Number(self.player.z) || 0 }
        : { x: 0, y: 72, z: 0 };
      var worldFingerprint = (self.world && typeof self.world.getWorldFingerprint === 'function')
        ? self.world.getWorldFingerprint()
        : '';
      var initialBlocks = (self.world && typeof self.world.exportModifiedBlockList === 'function')
        ? self.world.exportModifiedBlockList(5000)
        : [];
      var initialBlockEntities = (self.world && MC.MPCoopSync && typeof MC.MPCoopSync.exportBlockEntitiesSnapshot === 'function')
        ? MC.MPCoopSync.exportBlockEntitiesSnapshot(self.world)
        : [];
      var hostOpts = {
        name: hostPlayerName,
        hostName: hostPlayerName,
        playerName: hostPlayerName,
        worldName: o.worldName || (self.currentWorldMeta ? self.currentWorldMeta.name : (hostPlayerName + "'s World")),
        worldMode: actualWorldMode,
        gameMode: requestedMinigame || actualGameMode,
        worldOptions: {
          worldType: actualWorldMode,
          minigame: requestedMinigame || ''
        },
        seed: canonicalSeed,
        seedInt: canonicalSeed,
        dimension: (self.world && self.world.dimension) || 'overworld',
        spawn: spawn,
        worldFingerprint: worldFingerprint,
        initialBlocks: initialBlocks,
        initialBlockEntities: initialBlockEntities,
        visibility: visibility,
        isPublic: visibility === 'public',
        pvpEnabled: o.pvpEnabled !== undefined ? Boolean(o.pvpEnabled) : true,
        skin: (self.settings && self.settings.playerSkin) || 'steve'
      };
      return Promise.resolve(MC.Multiplayer.hostOnlineRoom(hostOpts, function () {
        return self.getMultiplayerWorldState();
      })).then(function (res) {
        if (res && (res.ok || res.code || res.roomCode)) {
          var code = res.code || res.roomCode || (MC.Multiplayer.getStatus && MC.Multiplayer.getStatus().roomCode) || 'ROOM';
          if (self.world) self.world.pvpEnabled = res.pvpEnabled !== undefined ? Boolean(res.pvpEnabled) : true;
          self._attachMultiplayerSessionSystems(true, null);
          self._closeAllMenusForJoin();
          self._recordShopEvent('online_room', 1);
          self._syncLocalCosmetics(true);
          if (MC.Advancements && typeof MC.Advancements.emit === 'function') {
            MC.Advancements.emit('multiplayer_joined', { code: code, role: 'host' });
          }
          if (self.ui) {
            if (self.ui.screen !== 'playing' && typeof self.ui.setScreen === 'function') {
              self.ui.setScreen('playing');
            }
            var visLabel = visibility === 'friends' ? ' (Friends Only)' : (visibility === 'private' ? ' (Private)' : '');
            self.ui.showToast('Room ' + code + ' live' + visLabel + ' — press Esc to copy invite link!');
            if (typeof self.ui.showActionbar === 'function') {
              self.ui.showActionbar('Room Code: ' + code + '  ·  Press Esc to Copy Invite Link');
            }
            var st = MC.Multiplayer.getStatus ? MC.Multiplayer.getStatus() : null;
            if (typeof self.ui.updateRoomHud === 'function') self.ui.updateRoomHud(st);
            if (typeof self.ui.updatePauseMultiplayerStrip === 'function') self.ui.updatePauseMultiplayerStrip(st);
          }
          self._requestPointerLockSafe();
          if (requestedMinigame) {
            self.startMiniGame(requestedMinigame);
          }
          if (MC.Presence && typeof MC.Presence.sendHeartbeat === 'function') {
            try { MC.Presence.sendHeartbeat(); } catch (_) {}
          }
          if (MC.Platform && typeof MC.Platform.heartbeat === 'function') {
            try { MC.Platform.heartbeat(code); } catch (_) {}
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
    var cleanCode = String(code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!cleanCode) return Promise.resolve(null);
    if (!MC.Multiplayer || typeof MC.Multiplayer.joinOnlineRoom !== 'function') {
      if (this.ui) this.ui.showToast('Online multiplayer module unavailable.');
      return Promise.resolve(null);
    }
    var joinName = self._getLocalPlayerName();
    var isSingleplayerWorld = Boolean(
      !this.isPreview && this.world && this.player && this.currentWorldMeta &&
      String(this.currentWorldMeta.id || '').indexOf('mp_') !== 0
    );
    var saveBeforeJoin = isSingleplayerWorld
      ? this.saveCurrentWorld(false, false).catch(function () {})
      : Promise.resolve();
    return saveBeforeJoin.then(function () {
      self._mpJoiningOnline = true;
      return Promise.resolve(MC.Multiplayer.joinOnlineRoom(cleanCode, {
        name: joinName,
        playerName: joinName,
        skin: (self.settings && self.settings.playerSkin) || 'steve'
      })).then(function (res) {
        self._mpJoiningOnline = false;
        if (res && (res.ok || res.connected || res.code)) {
          self._closeAllMenusForJoin();
          var room = (res.room && typeof res.room === 'object') ? res.room : res;
          var rawSeed = room.seedInt !== undefined && room.seedInt !== null
            ? room.seedInt
            : (room.seed !== undefined && room.seed !== null ? room.seed : (roomInfo && roomInfo.seed != null ? roomInfo.seed : 1337));
          var canonicalSeed = (MC.Noise && typeof MC.Noise.normalizeSeed === 'function')
            ? MC.Noise.normalizeSeed(rawSeed)
            : (Number(rawSeed) | 0);
          var rawWorldMode = (room.worldOptions && room.worldOptions.worldType) || room.worldMode || (roomInfo && roomInfo.worldMode) || 'default';
          var normWorldMode = (MC.WorldModes && typeof MC.WorldModes.normalizeMode === 'function')
            ? MC.WorldModes.normalizeMode(rawWorldMode)
            : rawWorldMode;
          var roomGameMode = (room.gameMode === 'creative' || room.gameMode === 'build_battle' || (roomInfo && roomInfo.gameMode === 'creative'))
            ? 'creative'
            : 'survival';
          var targetDim = (room.dimension === 'nether' || room.dimension === 'end') ? room.dimension : 'overworld';
          var snapshotBlocks = Array.isArray(res.blocks) ? res.blocks : [];

          // ALWAYS construct a fresh MC.World from the exact server-authoritative room snapshot!
          self._startWorldInternal({
            id: 'mp_' + cleanCode.replace(/[^a-z0-9_-]+/gi, '_'),
            name: room.worldName || room.name || (roomInfo && roomInfo.worldName) || ('Multiplayer (' + cleanCode + ')'),
            seed: canonicalSeed,
            worldMode: normWorldMode,
            gameMode: roomGameMode,
            dimension: targetDim,
            dayTime: typeof room.worldTime === 'number' ? room.worldTime : (typeof room.dayTime === 'number' ? room.dayTime : 0.14),
            dayCount: typeof room.dayCount === 'number' ? room.dayCount : 1,
            weather: room.weather || 'clear',
            spawn: room.spawn || null,
            blocks: snapshotBlocks
          }, false);
          if (self.world) {
            self.world.pvpEnabled = room.pvpEnabled !== undefined ? Boolean(room.pvpEnabled) : true;
          }
          self._attachMultiplayerSessionSystems(Boolean(res.isHost || res.isOwner), res);

          // Diagnostic fingerprint assertion (guarantees 100% deterministic worldgen match)
          if (room.worldFingerprint && self.world && typeof self.world.getWorldFingerprint === 'function') {
            var localFp = self.world.getWorldFingerprint();
            if (localFp !== room.worldFingerprint && typeof console !== 'undefined' && console.warn) {
              console.warn('[OpenVoxel Multiplayer V2] World fingerprint mismatch:', {
                local: localFp,
                server: room.worldFingerprint,
                seed: canonicalSeed,
                worldMode: normWorldMode
              });
            }
          }

          self._recordShopEvent('online_room', 1);
          self._syncLocalCosmetics(true);
          if (MC.Advancements && typeof MC.Advancements.emit === 'function') {
            MC.Advancements.emit('multiplayer_joined', { code: cleanCode, role: res.isOwner ? 'host' : 'guest' });
          }
          if (self.ui) {
            self.ui.showToast((res.isOwner ? 'Rejoined your Room ' : 'Joined Room ') + cleanCode + '!');
            var st = MC.Multiplayer.getStatus ? MC.Multiplayer.getStatus() : null;
            if (typeof self.ui.updateRoomHud === 'function') self.ui.updateRoomHud(st);
            if (typeof self.ui.updatePauseMultiplayerStrip === 'function') self.ui.updatePauseMultiplayerStrip(st);
          }
          self._requestPointerLockSafe();
          if (MC.Presence && typeof MC.Presence.sendHeartbeat === 'function') {
            try { MC.Presence.sendHeartbeat(); } catch (_) {}
          }
          if (MC.Platform && typeof MC.Platform.heartbeat === 'function') {
            try { MC.Platform.heartbeat(cleanCode); } catch (_) {}
          }
        } else if (self.ui) {
          var failStatus = res && res.status;
          var failMsg = (res && res.error) || '';
          if (failStatus === 410 || (res && res.code === 'ROOM_CLOSED')) {
            failMsg = 'Room ' + cleanCode + ' was closed by the host.';
          } else if (failStatus === 409) {
            failMsg = 'Room ' + cleanCode + ' is full.';
          } else if (failStatus === 404) {
            failMsg = 'Room ' + cleanCode + ' not found or expired.';
          } else if (failStatus === 403) {
            failMsg = failMsg || ('Room ' + cleanCode + ' is Friends Only — sign in or ask for an invite.');
          } else if (!failMsg) {
            failMsg = 'Could not join room ' + cleanCode + '.';
          }
          self.ui.showToast(failMsg);
        }
        return res;
      }).catch(function (err) {
        self._mpJoiningOnline = false;
        if (self.ui) self.ui.showToast('Join failed: ' + (err && err.message ? err.message : 'offline'));
        return null;
      });
    });
  };

  Game.prototype.leaveOnlineRoom = function (opts) {
    var silent = Boolean(opts && opts.silent);
    this._resetMultiplayerSessionSystems();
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
      if (typeof this.ui.updatePauseMultiplayerStrip === 'function') this.ui.updatePauseMultiplayerStrip(null);
      if (!silent) this.ui.showToast('Left multiplayer room.');
    }
    if (MC.Presence && typeof MC.Presence.sendHeartbeat === 'function') {
      try { MC.Presence.sendHeartbeat(); } catch (_) {}
    }
    if (MC.Platform && typeof MC.Platform.heartbeat === 'function') {
      try { MC.Platform.heartbeat(''); } catch (_) {}
    }
  };

  Game.prototype.closeOnlineRoom = function (explicitCode) {
    var self = this;
    var curCode = (MC.Multiplayer && typeof MC.Multiplayer.getRoomCode === 'function') ? MC.Multiplayer.getRoomCode() : '';
    var targetCode = explicitCode ? String(explicitCode).toUpperCase() : curCode;
    if (!targetCode || !MC.Multiplayer || typeof MC.Multiplayer.closeRoom !== 'function') {
      return Promise.resolve({ ok: false, error: 'No room to close' });
    }
    var closingCurrent = Boolean(curCode && curCode === targetCode);
    return Promise.resolve(MC.Multiplayer.closeRoom(targetCode)).then(function (res) {
      if (res && res.ok) {
        if (closingCurrent) {
          self._resetMultiplayerSessionSystems();
        }
        if (self.ui) {
          if (closingCurrent) {
            if (typeof self.ui.updateRoomHud === 'function') self.ui.updateRoomHud(null);
            if (typeof self.ui.updatePauseMultiplayerStrip === 'function') self.ui.updatePauseMultiplayerStrip(null);
          }
          self.ui.showToast('Closed room ' + targetCode + ' for everyone.');
        }
        if (closingCurrent && !self.isPreview) {
          self.quitToTitle();
        }
      } else if (self.ui) {
        self.ui.showToast((res && res.error) || 'Could not close room.');
      }
      return res;
    });
  };

  Game.prototype.openRealms = function (realmId) {
    this._clearInputs();
    this._releasePointerLock();
    if (MC.Realms && typeof MC.Realms.openModal === 'function') {
      MC.Realms.openModal(realmId ? { highlightRealmId: realmId } : undefined);
    } else if (this.ui) {
      this.ui.showToast('Realms module unavailable.');
    }
  };

  Game.prototype.openWorldMap = function () {
    this._clearInputs();
    this._releasePointerLock();
    if (MC.WorldMap && typeof MC.WorldMap.openModal === 'function') {
      MC.WorldMap.openModal(this);
    } else if (this.ui) {
      this.ui.showToast('World Map module unavailable.');
    }
  };

  Game.prototype.openReplays = function () {
    this._clearInputs();
    this._releasePointerLock();
    if (MC.Replays && typeof MC.Replays.openBrowser === 'function') {
      MC.Replays.openBrowser(this);
    } else if (this.ui) {
      this.ui.showToast('Replays module unavailable.');
    }
  };

  Game.prototype.toggleReplayRecording = function () {
    if (!MC.Replays) {
      if (this.ui) this.ui.showToast('Replays module unavailable.');
      return false;
    }
    if (typeof MC.Replays.isRecording === 'function' && MC.Replays.isRecording()) {
      MC.Replays.stopRecording({ openSaveDialog: true });
      if (this.ui && typeof this.ui.updateReplayRecordButton === 'function') {
        this.ui.updateReplayRecordButton(false);
      }
      return false;
    }
    if (typeof MC.Replays.startRecording === 'function') {
      MC.Replays.startRecording(this);
      if (this.ui && typeof this.ui.updateReplayRecordButton === 'function') {
        this.ui.updateReplayRecordButton(true);
      }
      return true;
    }
    return false;
  };

  Game.prototype.openSnapshots = function (worldId, worldName) {
    this._clearInputs();
    this._releasePointerLock();
    var wid = worldId || (this.currentWorldMeta ? this.currentWorldMeta.id : '');
    var wname = worldName || (this.currentWorldMeta ? this.currentWorldMeta.name : 'Current World');
    if (MC.Snapshots && typeof MC.Snapshots.openModal === 'function') {
      MC.Snapshots.openModal(wid, wname);
    } else if (this.ui) {
      this.ui.showToast('Snapshots module unavailable.');
    }
  };

  Game.prototype.openPacks = function () {
    this._clearInputs();
    this._releasePointerLock();
    if (MC.Packs && typeof MC.Packs.openModal === 'function') {
      MC.Packs.openModal(this);
    } else if (this.ui) {
      this.ui.showToast('Resource Packs module unavailable.');
    }
  };

  Game.prototype.openInviteFriends = function () {
    this._clearInputs();
    this._releasePointerLock();
    if (MC.Presence && typeof MC.Presence.openInviteModal === 'function') {
      MC.Presence.openInviteModal(this);
    } else if (this.ui) {
      this.ui.showToast('Sign in via Online Hub to invite friends.');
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
    if (MC.Advancements && typeof MC.Advancements.emit === 'function') {
      MC.Advancements.emit('blueprint_pasted', { name: this._activeBlueprint.name || 'Blueprint' });
    }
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
    if (!bpItem) return;
    var bp = null;
    if (MC.Shop && typeof MC.Shop.getShopBlueprint === 'function') {
      bp = MC.Shop.getShopBlueprint(bpItem.blueprintId || bpItem.id);
    }
    if (!bp && bpItem.blueprintId && MC.Blueprints && typeof MC.Blueprints.getById === 'function') {
      bp = MC.Blueprints.getById(bpItem.blueprintId);
    }
    if (!bp && MC.Blueprints && typeof MC.Blueprints.getAll === 'function') {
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
    var ensureWorld = (this.isPreview || !this.world || !this.player)
      ? this.startQuickWorld((mode === 'build_battle' || mode === 'creative') ? 'creative' : 'survival', undefined, mode === 'build_battle' ? 'superflat' : 'default')
      : Promise.resolve();

    return ensureWorld.then(function () {
      if (!self.world || !self.player) return null;
      if (self.ui && self.ui.screen !== 'playing' && typeof self.ui.setScreen === 'function') {
        self.ui.setScreen('playing');
      }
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

  function isLocalDebugHost() {
    if (typeof window === 'undefined' || !window.location) return false;
    var proto = String(window.location.protocol || '');
    if (proto === 'file:') return true;
    var host = String(window.location.hostname || '').toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1' || host === '';
  }

  Game.prototype._exposeDebugAPI = function () {
    if (!isLocalDebugHost()) {
      return;
    }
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
      openRealms: function (id) { return self.openRealms(id); },
      openWorldMap: function () { return self.openWorldMap(); },
      openReplays: function () { return self.openReplays(); },
      toggleReplayRecording: function () { return self.toggleReplayRecording(); },
      openSnapshots: function (id, name) { return self.openSnapshots(id, name); },
      openPacks: function () { return self.openPacks(); },
      openInviteFriends: function () { return self.openInviteFriends(); },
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
    if (MC.Interactions && typeof MC.Interactions.install === 'function') {
      MC.Interactions.install(MC);
    }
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
