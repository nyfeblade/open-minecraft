(function (MC) {
  'use strict';

  var DAY_CYCLE_SEC = 600; // 10-minute full day/night cycle
  var AUTO_SAVE_INTERVAL = 30;
  var BASE_MOUSE_SENS = 0.0022;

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
    this._dragLooking = false;
    this._wasDead = false;
    this._wasInWater = false;
    this._sleepState = null;
    this._sleepAlpha = 0;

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

    // Initialize UI
    this.ui = new MC.UI({
      getContext: function () { return self._getCommandContext(); },
      onClickSound: function () { self._audioCall('playClick'); },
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
      onChatSubmit: function (text) { self.execCommand(text); },
      onCloseOverlay: function () { self._requestPointerLockSafe(); },
      onSettingsChange: function (settings) { self._applySettings(settings); }
    });

    this._applySettings(this.ui.settings);

    // Initialize WebGL2 Renderer
    if (!this.canvas || !MC.Renderer) {
      this.ui.showFatalError('Failed to initialize Open Minecraft: WebGL2 renderer module missing.');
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
    this._exposeDebugAPI();

    // Load saved worlds list for Title Screen
    this.refreshWorldList();

    // Boot live animated 3D preview world behind the Title Screen
    this._startPreviewWorld();
    this.ui.setScreen('title');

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

  Game.prototype._applySettings = function (settings) {
    if (!settings) return;
    this._audioCall('setMasterVolume', settings.masterVolume);
    this._audioCall('setMusicEnabled', !!settings.music);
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
    var sp = safeSpawnXYZ(this.world);
    this.previewCenter = { x: sp.x, y: sp.y + 8, z: sp.z };
    this.previewAngle = 0.4;

    var previewDist = Math.min(5, this.ui ? this.ui.settings.renderDist : 5);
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
    this.autoSaveTimer = 0;

    var mode = (record.gameMode || record.mode) === 'creative' ? 'creative' : 'survival';
    var seed = record.seed != null ? record.seed : (Math.floor(Math.random() * 2147483646) + 1);

    this.currentWorldMeta = {
      id: record.id || ('world_' + Date.now().toString(36)),
      name: record.name || 'New World',
      seed: seed,
      gameMode: mode,
      createdAt: record.createdAt || Date.now()
    };

    if (this.renderer && typeof this.renderer.clearAllChunks === 'function') {
      this.renderer.clearAllChunks();
    }

    this.world = new MC.World(seed);
    if (record.modifications && typeof this.world.importModifications === 'function') {
      this.world.importModifications(record.modifications);
    }
    var savedDim = record.dimension === 'nether' ? 'nether' : 'overworld';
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
    var sp = safeSpawnXYZ(this.world);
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
    this.player.onDimensionTravel = function (nextDim) {
      var target = (nextDim === 'nether' || nextDim === 'overworld')
        ? nextDim
        : ((self.world && self.world.dimension === 'nether') ? 'overworld' : 'nether');
      self.setDimension(target);
    };
    this.player.onSleep = function () {
      self.triggerSleep();
    };
    this._syncPlayerModeAliases();

    this.entities = MC.EntityManager ? new MC.EntityManager(this.world, this.audio) : null;

    // Pre-warm chunks around player so first rendered frame is complete
    var rd = (this.ui && this.ui.settings && this.ui.settings.renderDist) ? this.ui.settings.renderDist : 6;
    this.world.updateAround(this.player.x, this.player.z, rd, 180, this._onMeshReady, this._onChunkUnload);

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
      if (this.ui.settings.music) this._audioCall('startMusic');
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

  Game.prototype.startQuickWorld = function (mode, seed) {
    var self = this;
    var gm = mode === 'creative' ? 'creative' : 'survival';
    var name = gm === 'creative' ? 'Creative World' : 'Survival World';
    var seedVal = seed != null ? seed : (Math.floor(Math.random() * 2147483646) + 1);

    if (this.storage && typeof this.storage.createWorld === 'function') {
      return Promise.resolve(this.storage.createWorld({ name: name, seed: seedVal, gameMode: gm }))
        .then(function (rec) {
          self._startWorldInternal(rec, true);
          return rec;
        })
        .catch(function () {
          var fallback = { id: 'world_' + Date.now().toString(36), name: name, seed: seedVal, gameMode: gm };
          self._startWorldInternal(fallback, true);
          return fallback;
        });
    }
    var rec = { id: 'world_' + Date.now().toString(36), name: name, seed: seedVal, gameMode: gm };
    this._startWorldInternal(rec, true);
    return Promise.resolve(rec);
  };

  Game.prototype.createAndStartWorld = function (opts) {
    var self = this;
    var gm = opts && (opts.mode === 'creative' || opts.gameMode === 'creative') ? 'creative' : 'survival';
    var name = (opts && opts.name) || 'New World';
    var seed = (opts && opts.seed != null) ? opts.seed : (Math.floor(Math.random() * 2147483646) + 1);

    if (this.storage && typeof this.storage.createWorld === 'function') {
      return Promise.resolve(this.storage.createWorld({ name: name, seed: seed, gameMode: gm }))
        .then(function (rec) {
          self._startWorldInternal(rec, true);
          return rec;
        });
    }
    var rec = { id: 'world_' + Date.now().toString(36), name: name, seed: seed, gameMode: gm };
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
    return {
      id: this.currentWorldMeta.id,
      name: this.currentWorldMeta.name,
      seed: this.world.seed,
      dimension: this.world.dimension || 'overworld',
      gameMode: this.player.gameMode,
      dayTime: this.dayTime,
      dayCount: this.dayCount,
      weather: this.weather,
      player: typeof this.player.serialize === 'function' ? this.player.serialize() : null,
      inventory: (this.player.inventory && typeof this.player.inventory.serialize === 'function')
        ? this.player.inventory.serialize()
        : null,
      modifications: typeof this.world.exportModifications === 'function' ? this.world.exportModifications() : null,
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

  Game.prototype.openModal = function (name, blockPos) {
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

  Game.prototype.setDimension = function (targetDim) {
    if (!this.world || !this.player) return { ok: false, dimension: 'overworld' };
    var dim = String(targetDim || '').toLowerCase() === 'nether' ? 'nether' : 'overworld';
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

    var rd = (this.ui && this.ui.settings && this.ui.settings.renderDist) ? this.ui.settings.renderDist : 6;
    if (typeof this.world.updateAround === 'function') {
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

    this._audioCall('playPortal');
    if (this.ui) {
      this.ui.addChatMessage(dim === 'nether' ? 'Entered The Nether!' : 'Returned to the Overworld!', 'sys');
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
    var rd = (this.ui && this.ui.settings && this.ui.settings.renderDist) ? this.ui.settings.renderDist : 6;
    if (typeof this.world.updateAround === 'function') {
      this.world.updateAround(this.player.x, this.player.z, rd, 60, this._onMeshReady, this._onChunkUnload);
    }
    return { ok: true, pos: [baseX, baseY, baseZ] };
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
      var rd = (this.ui && this.ui.settings && this.ui.settings.renderDist) ? this.ui.settings.renderDist : 6;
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
  Game.prototype._requestPointerLockSafe = function () {
    if (!this.canvas || typeof this.canvas.requestPointerLock !== 'function') return;
    if (document.pointerLockElement === this.canvas) return;
    try {
      var res = this.canvas.requestPointerLock();
      if (res && typeof res.catch === 'function') {
        res.catch(function () {});
      }
    } catch (_) {}
  };

  Game.prototype._releasePointerLock = function () {
    if (document.pointerLockElement && typeof document.exitPointerLock === 'function') {
      this._intentionalUnlock = true;
      try {
        document.exitPointerLock();
      } catch (_) {}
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
      // Handled gracefully without uncaught errors
    });

    document.addEventListener('pointerlockchange', function () {
      var locked = document.pointerLockElement === self.canvas;
      var wasLocked = self.pointerLocked;
      self.pointerLocked = locked;
      if (!locked && wasLocked) {
        if (self._intentionalUnlock) {
          self._intentionalUnlock = false;
        } else if (self.ui && self.ui.screen === 'playing') {
          self.pauseGame();
        }
      } else if (locked) {
        self._intentionalUnlock = false;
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
      if (self.ui.screen !== 'playing') return;
      self._audioCall('unlock');
      if (self.ui.settings.music) self._audioCall('startMusic');

      if (!self.pointerLocked) {
        self._requestPointerLockSafe();
        if (e.button === 0) self._dragLooking = true;
      }

      if (e.button === 0) {
        self.mouseButtons.left = true;
        self._pendingAttackPress = true;
      } else if (e.button === 2) {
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
      var sens = BASE_MOUSE_SENS * (self.ui ? self.ui.settings.sensitivity : 1.0);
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
      var code = e.code;
      var activeTag = document.activeElement ? document.activeElement.tagName : '';
      var typingInInput = activeTag === 'INPUT' || activeTag === 'TEXTAREA';

      // F3 Debug toggle works anywhere outside title/inputs
      if (code === 'F3' && self.ui.screen !== 'title') {
        e.preventDefault();
        self.ui.toggleF3();
        return;
      }

      // Escape handling across screens
      if (code === 'Escape') {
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
          self.resumeGame();
          return;
        }
        if (self.ui.screen === 'playing') {
          e.preventDefault();
          self.pauseGame();
          return;
        }
        return;
      }

      if (typingInInput) return;

      // E toggles inventory / closes open modal
      if (code === 'KeyE') {
        if (self.ui.screen === 'modal') {
          e.preventDefault();
          self.ui.closeModal();
          return;
        }
        if (self.ui.screen === 'playing' && self.player) {
          e.preventDefault();
          var modalType = self.player.gameMode === 'creative' ? 'creative' : 'inventory';
          self.openModal(modalType);
          return;
        }
      }

      if (self.ui.screen !== 'playing') return;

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

    var settings = this.ui ? this.ui.settings : { renderDist: 6, fov: 75, clouds: true, particles: true };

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

    if (this.renderer) {
      this.renderer.render({
        camPos: [camX, camY, camZ],
        yaw: yaw,
        pitch: pitch,
        fovDeg: settings.fov,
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
        targetBlock: null,
        crackStage: -1,
        boxes: [],
        heldItem: null,
        settings: {
          clouds: !!settings.clouds,
          smoothLighting: true,
          particles: !!settings.particles
        }
      });
    }
  };

  Game.prototype._tickGameplay = function (dt, settings) {
    var self = this;
    var isPaused = this.ui.screen === 'pause';
    var isInteractive = this.ui.screen === 'playing';
    var rd = settings.renderDist;

    // Stream chunks around player even while modals are open
    if (this.world && this.player) {
      this.world.updateAround(this.player.x, this.player.z, rd, 6, this._onMeshReady, this._onChunkUnload);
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

      // Tick World (fluid flow, furnaces, grass spread)
      if (typeof this.world.tick === 'function') {
        this.world.tick(dt, [this.player.x, this.player.y, this.player.z], this.entities);
      }

      // Tick Player
      this.player.update(dt, input, this.world, this.entities, this.audio, {
        dayTime: this.dayTime,
        onMessage: function (msg) {
          if (self.ui && msg) self.ui.addChatMessage(msg, 'sys');
        },
        onOpenUI: function (uiType, info) {
          var pos = info ? [info.x, info.y, info.z] : null;
          self.openModal(uiType, pos);
        },
        onDimensionTravel: function (nextDim) {
          var target = (nextDim === 'nether' || nextDim === 'overworld')
            ? nextDim
            : ((self.world && self.world.dimension === 'nether') ? 'overworld' : 'nether');
          self.setDimension(target);
        },
        onSleep: function () {
          self.triggerSleep();
        }
      });
      this._syncPlayerModeAliases();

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
        this.entities.update(dt, this.world, this.player, this.dayTime, this.audio);
      }

      // Auto-save every 30s
      this.autoSaveTimer += dt;
      if (this.autoSaveTimer >= AUTO_SAVE_INTERVAL) {
        this.autoSaveTimer = 0;
        this.saveCurrentWorld(false);
      }
    }

    // Render 3D Frame
    var camPos = this.player ? this.player.getEyePosition() : [0, 64, 0];
    var underwater = this.player ? this.player.getUnderwaterState() : 0;
    var boxes = this.entities ? (this.entities.boxes || this.entities.getRenderBoxes(this.world)) : [];
    var heldItem = this.player ? this.player.getHeldItemState(this.world) : null;
    var activeDim = (this.world && this.world.dimension) ? this.world.dimension : 'overworld';
    var bowCharge = (this.player && typeof this.player.bowCharge === 'number') ? clamp(this.player.bowCharge, 0, 1) : 0;
    var damageTilt = (this.player && typeof this.player.damageTilt === 'number') ? this.player.damageTilt : 0;
    var portalAlpha = this.player
      ? clamp(typeof this.player.portalAlpha === 'number' ? this.player.portalAlpha : ((this.player.portalTimer || 0) / 2.5), 0, 1)
      : 0;
    var sleepAlpha = clamp(Math.max(this._sleepAlpha || 0, (this.player && this.player.sleepFade) || 0), 0, 1);

    if (this.renderer) {
      this.renderer.render({
        camPos: camPos,
        yaw: this.player ? this.player.yaw : 0,
        pitch: this.player ? this.player.pitch : 0,
        fovDeg: settings.fov,
        timeSec: this.timeSec,
        dayTime: this.dayTime,
        renderDist: rd,
        dimension: activeDim,
        weather: this.weather,
        underwater: underwater,
        bowCharge: bowCharge,
        damageTilt: damageTilt,
        portalAlpha: portalAlpha,
        sprinting: !!(this.player && this.player.sprinting),
        targetBlock: this.player ? this.player.targetBlock : null,
        crackStage: this.player ? this.player.crackStage : -1,
        boxes: boxes,
        heldItem: heldItem,
        settings: {
          clouds: !!settings.clouds,
          smoothLighting: true,
          particles: !!settings.particles
        }
      });
    }

    // Update HUD & Debug Overlay
    if (this.ui && this.player && this.world) {
      var ex = Math.floor(camPos[0]), ey = Math.floor(camPos[1]), ez = Math.floor(camPos[2]);
      var skyLight = this.world.getSkyLight ? this.world.getSkyLight(ex, ey, ez) : 15;
      var blockLight = this.world.getBlockLight ? this.world.getBlockLight(ex, ey, ez) : 0;
      var biomeId = this.world.getBiome ? this.world.getBiome(ex, ez) : 2;
      var entStats = this.entities && this.entities.getStats ? this.entities.getStats() : null;
      var entTotal = entStats ? (entStats.mobs + entStats.drops + entStats.tnts + entStats.arrows + (entStats.xpOrbs || 0)) : 0;
      var tb = this.player.targetBlock;
      var tbId = tb ? this.world.getBlock(tb[0], tb[1], tb[2]) : 0;

      this.ui.updateHUD(dt, {
        fps: this.fps,
        pos: [this.player.x, this.player.y, this.player.z],
        yaw: this.player.yaw,
        pitch: this.player.pitch,
        mode: this.player.gameMode,
        flying: !!this.player.flying,
        dimension: activeDim,
        health: this.player.health,
        hunger: this.player.hunger,
        armor: this._getArmorPoints(),
        xpLevel: this.player.xpLevel || 0,
        xpProgress: this.player.xpProgress || 0,
        bowCharge: bowCharge,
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
        entitiesCount: entTotal,
        chunksLoaded: this.world.chunks ? this.world.chunks.size : 0,
        seed: this.world.seed,
        worldName: this.currentWorldMeta ? this.currentWorldMeta.name : 'World'
      });
    }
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
      chunksLoaded: (this.world && this.world.chunks) ? this.world.chunks.size : 0,
      entitiesCount: entStats ? entStats.mobs : 0,
      entityStats: entStats,
      targetBlock: this.player ? this.player.targetBlock : null
    };
  };

  Game.prototype._exposeDebugAPI = function () {
    var self = this;
    var debug = {
      startQuickWorld: function (mode, seed) { return self.startQuickWorld(mode, seed); },
      teleport: function (x, y, z) { return self.teleport(x, y, z); },
      setDayTime: function (t) { return self.setDayTime(t); },
      setWeather: function (w) { return self.setWeather(w); },
      spawnMob: function (type) { return self.spawnMob(type); },
      openModal: function (name, blockPos) { return self.openModal(name, blockPos); },
      execCommand: function (cmd) { return self.execCommand(cmd); },
      setDimension: function (dim) { return self.setDimension(dim); },
      buildPortal: function () { return self.buildPortal(); },
      giveArmor: function (tier) { return self.giveArmor(tier); },
      addXP: function (n) { return self.addXP(n); },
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
      game:     { enumerable: true, get: function () { return self; } }
    });

    window.__MC_DEBUG__ = debug;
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
