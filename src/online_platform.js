(function (MC) {
  'use strict';

  var STORAGE_PREFIX = 'openvoxel_platform_v4_';
  var TOKEN_KEY = STORAGE_PREFIX + 'token';
  var OFFLINE_USERS_KEY = STORAGE_PREFIX + 'offline_users';
  var OFFLINE_SESSION_KEY = STORAGE_PREFIX + 'offline_session';
  var OFFLINE_GALLERY_KEY = STORAGE_PREFIX + 'offline_gallery';
  var OFFLINE_LEADERBOARD_KEY = STORAGE_PREFIX + 'offline_leaderboard';

  var MINIGAME_MODES = Object.freeze([
    Object.freeze({
      id: 'survival',
      name: 'Survival',
      badge: 'CLASSIC',
      description: 'Gather resources, craft gear, conquer bosses, and survive together.',
      rewardCoins: 0,
      minPlayers: 1,
      maxPlayers: 12
    }),
    Object.freeze({
      id: 'creative',
      name: 'Creative',
      badge: 'SANDBOX',
      description: 'Unlimited blocks, flight, and collaborative blueprint building.',
      rewardCoins: 0,
      minPlayers: 1,
      maxPlayers: 12
    }),
    Object.freeze({
      id: 'spleef',
      name: 'Spleef Arena',
      badge: 'MINI-GAME',
      description: '3-layer 21x21 Snow arena over lava with Diamond Shovels. Last standing wins +200 VC!',
      rewardCoins: 200,
      minPlayers: 2,
      maxPlayers: 12
    }),
    Object.freeze({
      id: 'build_battle',
      name: 'Build Battle',
      badge: 'MINI-GAME',
      description: '15x15 walled plots, surprise theme, 180s build timer, and 1-5 star voting. Winner earns +250 VC!',
      rewardCoins: 250,
      minPlayers: 2,
      maxPlayers: 8
    }),
    Object.freeze({
      id: 'skywars',
      name: 'Skywars Arena',
      badge: 'MINI-GAME',
      description: 'Floating spawn islands surrounding a rich central Diamond island. Last warrior wins +300 VC!',
      rewardCoins: 300,
      minPlayers: 2,
      maxPlayers: 12
    })
  ]);

  var BUILD_BATTLE_THEMES = Object.freeze([
    'Medieval Castle',
    'Spaceship',
    'Giant Creeper',
    'Pirate Ship',
    'Lighthouse',
    'Cozy Cafe',
    'Dragon Lair',
    'Treehouse Village',
    'Submarine',
    'Wizard Tower',
    'Haunted Mansion',
    'Rocket Launchpad',
    'Ancient Pyramid',
    'Floating Island',
    'Volcano Fortress',
    'Sushi Bar',
    'Steampunk Airship',
    'Ice Palace',
    'Pixel Arcade',
    'Robot Mech'
  ]);

  var LEADERBOARD_METRICS = Object.freeze([
    { id: 'blocksMined', label: 'Blocks Mined' },
    { id: 'mobsSlain', label: 'Mobs Slain' },
    { id: 'bossesDefeated', label: 'Bosses' },
    { id: 'coins', label: 'VoxelCoins' },
    { id: 'minigameWins', label: 'Mini-Game Wins' },
    { id: 'advancements', label: 'Advancements' }
  ]);

  // ---------------------------------------------------------------------------
  // Internal Environment & Storage Helpers
  // ---------------------------------------------------------------------------

  function getStorage() {
    try {
      if (typeof localStorage !== 'undefined' && localStorage && typeof localStorage.getItem === 'function') {
        return localStorage;
      }
    } catch (_) {}
    return null;
  }

  function storageGetJson(key, fallback) {
    var store = getStorage();
    if (!store) return fallback;
    try {
      var raw = store.getItem(key);
      if (!raw) return fallback;
      return JSON.parse(raw);
    } catch (_) {
      return fallback;
    }
  }

  function storageSetJson(key, value) {
    var store = getStorage();
    if (!store) return false;
    try {
      store.setItem(key, JSON.stringify(value));
      return true;
    } catch (_) {
      return false;
    }
  }

  function getFetchFn() {
    if (typeof fetch === 'function') return fetch;
    if (typeof globalThis !== 'undefined' && typeof globalThis.fetch === 'function') return globalThis.fetch;
    if (typeof window !== 'undefined' && typeof window.fetch === 'function') return window.fetch;
    return null;
  }

  function getBlocksMap() {
    return MC.BLOCKS || MC.B || {};
  }

  function getItemsMap() {
    return MC.ITEMS || {};
  }

  function blk(name, fallbackId) {
    var B = getBlocksMap();
    return B[name] !== undefined ? B[name] : fallbackId;
  }

  function itm(name, fallbackId) {
    var I = getItemsMap();
    return I[name] !== undefined ? I[name] : fallbackId;
  }

  function computeLevel(xp) {
    var safe = Math.max(0, Number(xp) || 0);
    return Math.max(1, Math.floor(Math.sqrt(safe / 50)) + 1);
  }

  function computeBadge(level, bosses, wins) {
    if (level >= 50 || (bosses || 0) >= 20) return 'Mythic';
    if (level >= 35 || (wins || 0) >= 50) return 'Legend';
    if (level >= 22 || (bosses || 0) >= 5) return 'Master';
    if (level >= 14 || (wins || 0) >= 10) return 'Champion';
    if (level >= 8) return 'Explorer';
    if (level >= 3) return 'Builder';
    return 'Novice';
  }

  function randomCode(len) {
    var chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    var out = '';
    if (typeof crypto !== 'undefined' && crypto && typeof crypto.getRandomValues === 'function') {
      var bytes = new Uint8Array(len);
      crypto.getRandomValues(bytes);
      for (var i = 0; i < len; i++) {
        out += chars.charAt(bytes[i] % chars.length);
      }
      return out;
    }
    for (var j = 0; j < len; j++) {
      out += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return out;
  }

  function bytesToHex(bytes) {
    var out = '';
    for (var i = 0; i < bytes.length; i++) {
      var h = bytes[i].toString(16);
      out += h.length < 2 ? ('0' + h) : h;
    }
    return out;
  }

  function randomHexBytes(byteLen) {
    if (typeof crypto !== 'undefined' && crypto && typeof crypto.getRandomValues === 'function') {
      var b = new Uint8Array(byteLen);
      crypto.getRandomValues(b);
      return bytesToHex(b);
    }
    return randomCode(byteLen * 2).toLowerCase();
  }

  function fallbackSaltedHash(password, salt) {
    var str = String(salt) + ':' + String(password);
    var h1 = 0x811c9dc5;
    var h2 = 0x9e3779b9;
    for (var round = 0; round < 1000; round++) {
      for (var i = 0; i < str.length; i++) {
        var c = str.charCodeAt(i);
        h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
        h2 = Math.imul(h2 ^ ((c + round) & 0xff), 0x85ebca6b) >>> 0;
      }
      h1 = (h1 ^ (h2 >>> 13)) >>> 0;
      h2 = (h2 ^ (h1 >>> 11)) >>> 0;
    }
    return 'fb1:' + h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
  }

  function hashOfflinePassword(password, salt) {
    var passStr = String(password || '');
    var saltStr = String(salt || randomHexBytes(16));
    if (
      typeof crypto !== 'undefined' && crypto && crypto.subtle &&
      typeof crypto.subtle.importKey === 'function' &&
      typeof crypto.subtle.deriveBits === 'function' &&
      typeof TextEncoder === 'function'
    ) {
      var enc = new TextEncoder();
      return crypto.subtle.importKey(
        'raw',
        enc.encode(passStr),
        { name: 'PBKDF2' },
        false,
        ['deriveBits']
      ).then(function (keyMat) {
        return crypto.subtle.deriveBits(
          { name: 'PBKDF2', salt: enc.encode(saltStr), iterations: 100000, hash: 'SHA-256' },
          keyMat,
          256
        );
      }).then(function (bits) {
        return { salt: saltStr, hash: 'pbkdf2:' + bytesToHex(new Uint8Array(bits)) };
      }).catch(function () {
        return { salt: saltStr, hash: fallbackSaltedHash(passStr, saltStr) };
      });
    }
    return Promise.resolve({ salt: saltStr, hash: fallbackSaltedHash(passStr, saltStr) });
  }

  function constantTimeStrEq(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length || !a.length) return false;
    var diff = 0;
    for (var i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return diff === 0;
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatNumber(n) {
    var v = Number(n) || 0;
    try {
      return v.toLocaleString('en-US');
    } catch (_) {
      return String(v);
    }
  }

  // ---------------------------------------------------------------------------
  // Offline Starter Gallery & Local Fallback Store
  // ---------------------------------------------------------------------------

  function makeOfflineStarterGallery() {
    var now = Date.now();
    return [
      {
        id: 'seed_bp_guard_tower',
        kind: 'blueprint',
        title: 'Medieval Guard Tower',
        description: '5x9x5 stone brick fortress tower with battlements and corner lanterns.',
        authorId: 'system_curator',
        authorName: 'OpenVoxel Builders',
        tags: ['medieval', 'castle', 'tower'],
        likes: 42,
        downloads: 118,
        createdAt: now - 8 * 3600000,
        payload: {
          version: 1,
          id: 'gal_bp_guard_tower',
          name: 'Medieval Guard Tower',
          author: 'OpenVoxel Builders',
          size: [5, 6, 5],
          palette: ['COBBLESTONE', 'STONE_BRICKS', 'OAK_PLANKS', 'LANTERN'],
          blocks: [
            [0, 0, 0, 0], [4, 0, 0, 0], [0, 0, 4, 0], [4, 0, 4, 0],
            [0, 1, 0, 1], [4, 1, 0, 1], [0, 1, 4, 1], [4, 1, 4, 1],
            [1, 4, 1, 2], [2, 4, 2, 2], [3, 4, 3, 2],
            [0, 5, 0, 3], [4, 5, 0, 3], [0, 5, 4, 3], [4, 5, 4, 3]
          ]
        }
      },
      {
        id: 'seed_bp_cyber_pagoda',
        kind: 'blueprint',
        title: 'Neon Cyber Pagoda',
        description: 'Futuristic obsidian and cyan-neon pavilion with glowing core.',
        authorId: 'system_curator',
        authorName: 'VoxelArchitect',
        tags: ['cyber', 'neon', 'modern'],
        likes: 37,
        downloads: 94,
        createdAt: now - 7 * 3600000,
        payload: {
          version: 1,
          id: 'gal_bp_cyber_pagoda',
          name: 'Neon Cyber Pagoda',
          author: 'VoxelArchitect',
          size: [5, 5, 5],
          palette: ['OBSIDIAN', 'CONCRETE_CYAN', 'CONCRETE_PURPLE', 'GLOWSTONE'],
          blocks: [
            [0, 0, 0, 0], [4, 0, 0, 0], [0, 0, 4, 0], [4, 0, 4, 0],
            [1, 1, 1, 1], [3, 1, 1, 1], [1, 1, 3, 1], [3, 1, 3, 1],
            [0, 3, 0, 2], [4, 3, 4, 2], [2, 4, 2, 3]
          ]
        }
      },
      {
        id: 'seed_bp_hobbit_burrow',
        kind: 'blueprint',
        title: 'Cozy Hobbit Burrow',
        description: 'Hillside oak burrow topped with lush grass and warm interior.',
        authorId: 'system_curator',
        authorName: 'ShireCraft',
        tags: ['cozy', 'nature', 'starter'],
        likes: 51,
        downloads: 163,
        createdAt: now - 6 * 3600000,
        payload: {
          version: 1,
          id: 'gal_bp_hobbit_burrow',
          name: 'Cozy Hobbit Burrow',
          author: 'ShireCraft',
          size: [5, 4, 5],
          palette: ['OAK_PLANKS', 'DIRT', 'GRASS', 'LANTERN'],
          blocks: [
            [1, 0, 1, 0], [2, 0, 2, 0], [3, 0, 3, 0],
            [0, 1, 0, 1], [4, 1, 4, 1],
            [1, 3, 1, 2], [2, 3, 2, 2], [3, 3, 3, 2], [2, 2, 2, 3]
          ]
        }
      },
      {
        id: 'seed_bp_sky_lighthouse',
        kind: 'blueprint',
        title: 'Sky Lighthouse Beacon',
        description: 'Red-and-white coastal lighthouse with golden beacon crown.',
        authorId: 'system_curator',
        authorName: 'HarborMaster',
        tags: ['coastal', 'tower', 'lighthouse'],
        likes: 29,
        downloads: 76,
        createdAt: now - 5 * 3600000,
        payload: {
          version: 1,
          id: 'gal_bp_sky_lighthouse',
          name: 'Sky Lighthouse Beacon',
          author: 'HarborMaster',
          size: [3, 7, 3],
          palette: ['WOOL_RED', 'CONCRETE_WHITE', 'GLOWSTONE', 'GOLD_BLOCK'],
          blocks: [
            [1, 0, 1, 0], [1, 1, 1, 1], [1, 2, 1, 0], [1, 3, 1, 1],
            [1, 4, 1, 2], [1, 5, 1, 2], [1, 6, 1, 3]
          ]
        }
      },
      {
        id: 'seed_skin_diamond_paladin',
        kind: 'skin',
        title: 'Diamond Paladin',
        description: 'Gleaming cerulean plate armor with royal gold trim and crimson plume.',
        authorId: 'system_curator',
        authorName: 'KnightForge',
        tags: ['knight', 'armor', 'diamond', 'pvp'],
        likes: 64,
        downloads: 210,
        createdAt: now - 4 * 3600000,
        payload: {
          version: 1,
          id: 'diamond_paladin',
          base: 'knight',
          name: 'Diamond Paladin',
          palette: {
            skin: '#d9ad8b', hair: '#3b2c20', eyes: '#38e8ff',
            shirt: '#22c7e5', pants: '#178ea8', shoes: '#135f73',
            accent: '#f5c542', capeColor: '#c92a2a'
          },
          previewColors: ['#22c7e5', '#f5c542', '#178ea8', '#c92a2a']
        }
      },
      {
        id: 'seed_skin_cyber_runner',
        kind: 'skin',
        title: 'Neon Cyber Runner',
        description: 'Carbon streetwear laced with glowing magenta and cyan circuit lines.',
        authorId: 'system_curator',
        authorName: 'SynthPixel',
        tags: ['cyberpunk', 'neon', 'futuristic'],
        likes: 58,
        downloads: 185,
        createdAt: now - 3 * 3600000,
        payload: {
          version: 1,
          id: 'cyber_runner',
          base: 'steve',
          name: 'Neon Cyber Runner',
          palette: {
            skin: '#c89676', hair: '#151821', eyes: '#00f5d4',
            shirt: '#1d2233', pants: '#121520', shoes: '#ff2e93',
            accent: '#00f5d4', capeColor: '#7b2cbf'
          },
          previewColors: ['#1d2233', '#00f5d4', '#ff2e93', '#7b2cbf']
        }
      },
      {
        id: 'seed_skin_forest_ranger',
        kind: 'skin',
        title: 'Emerald Forest Ranger',
        description: 'Moss-green hooded cloak with leather straps and golden leaf clasp.',
        authorId: 'system_curator',
        authorName: 'SylvanScout',
        tags: ['nature', 'ranger', 'survival'],
        likes: 47,
        downloads: 142,
        createdAt: now - 2 * 3600000,
        payload: {
          version: 1,
          id: 'forest_ranger',
          base: 'explorer',
          name: 'Emerald Forest Ranger',
          palette: {
            skin: '#e0b38d', hair: '#6b3e26', eyes: '#2ecc71',
            shirt: '#2d6a4f', pants: '#4a3525', shoes: '#2b1d14',
            accent: '#95d5b2', capeColor: '#1b4332'
          },
          previewColors: ['#2d6a4f', '#95d5b2', '#4a3525', '#1b4332']
        }
      },
      {
        id: 'seed_skin_void_mage',
        kind: 'skin',
        title: 'Obsidian Void Mage',
        description: 'End-touched obsidian robes woven with glowing amethyst runes.',
        authorId: 'system_curator',
        authorName: 'EnderScribe',
        tags: ['magic', 'void', 'end'],
        likes: 53,
        downloads: 169,
        createdAt: now - 1 * 3600000,
        payload: {
          version: 1,
          id: 'void_mage',
          base: 'alex',
          name: 'Obsidian Void Mage',
          palette: {
            skin: '#c4b8d6', hair: '#1c102b', eyes: '#d946ef',
            shirt: '#241438', pants: '#160b24', shoes: '#0c0614',
            accent: '#c084fc', capeColor: '#581c87'
          },
          previewColors: ['#241438', '#c084fc', '#d946ef', '#581c87']
        }
      }
    ];
  }

  function loadOfflineUsers() {
    var data = storageGetJson(OFFLINE_USERS_KEY, {});
    return (data && typeof data === 'object' && !Array.isArray(data)) ? data : {};
  }

  function saveOfflineUsers(users) {
    storageSetJson(OFFLINE_USERS_KEY, users);
  }

  function loadOfflineGallery() {
    var items = storageGetJson(OFFLINE_GALLERY_KEY, null);
    if (!Array.isArray(items) || items.length === 0) {
      items = makeOfflineStarterGallery();
      storageSetJson(OFFLINE_GALLERY_KEY, items);
    }
    return items;
  }

  function loadOfflineLeaderboard() {
    var entries = storageGetJson(OFFLINE_LEADERBOARD_KEY, null);
    if (!Array.isArray(entries)) {
      entries = [];
      storageSetJson(OFFLINE_LEADERBOARD_KEY, entries);
    }
    return entries;
  }

  // ---------------------------------------------------------------------------
  // Platform Client State & HTTP Helper
  // ---------------------------------------------------------------------------

  var state = {
    apiBase: '',
    online: false,
    initialized: false,
    user: null,
    token: null,
    friends: [],
    authListeners: []
  };

  function setStoredToken(token) {
    // Keep token in volatile JS memory only; browser sessions use HttpOnly ov_session cookie.
    state.token = token || null;
    var store = getStorage();
    if (!store) return;
    try {
      store.removeItem(TOKEN_KEY);
    } catch (_) {}
  }

  function loadStoredToken() {
    // Clear any legacy localStorage session token to prevent XSS token theft.
    var store = getStorage();
    if (store) {
      try { store.removeItem(TOKEN_KEY); } catch (_) {}
    }
    return state.token || null;
  }

  function notifyAuthListeners() {
    var list = state.authListeners.slice();
    for (var i = 0; i < list.length; i++) {
      try {
        list[i](state.user, { online: state.online });
      } catch (_) {}
    }
  }

  function setCurrentUser(user) {
    state.user = user || null;
    notifyAuthListeners();
  }

  function isOnlineHttpOrigin() {
    try {
      var proto = (typeof window !== 'undefined' && window.location && typeof window.location.protocol === 'string')
        ? window.location.protocol.toLowerCase()
        : '';
      return proto === 'http:' || proto === 'https:';
    } catch (_) {
      return false;
    }
  }

  function delayMs(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  function apiRequest(path, opts, attempt) {
    var fetchFn = getFetchFn();
    if (!fetchFn) {
      return Promise.resolve({ networkError: true, error: 'fetch unavailable' });
    }
    var cfg = opts || {};
    var curAttempt = attempt || 0;
    var isAuthPath = typeof path === 'string' && path.indexOf('/api/auth') === 0;
    var retryDelays = [400, 1000];
    var headers = { 'Accept': 'application/json' };
    if (cfg.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    if (state.token) {
      headers['Authorization'] = 'Bearer ' + state.token;
    }
    var url = (state.apiBase || '') + path;
    return fetchFn(url, {
      method: cfg.method || 'GET',
      headers: headers,
      credentials: 'same-origin',
      body: cfg.body !== undefined ? JSON.stringify(cfg.body) : undefined
    }).then(function (resp) {
      var status = resp.status;
      return resp.text().then(function (txt) {
        var json = null;
        try {
          json = txt ? JSON.parse(txt) : null;
        } catch (_) {
          json = null;
        }
        var isTransientAuthStatus = status === 429 || status === 502 || status === 503 || status === 504;
        if (isAuthPath && isTransientAuthStatus && curAttempt < retryDelays.length) {
          return delayMs(retryDelays[curAttempt]).then(function () {
            return apiRequest(path, cfg, curAttempt + 1);
          });
        }
        if (status === 429) {
          return {
            networkError: false,
            status: 429,
            data: {
              ok: false,
              error: (json && json.error) || 'Server is busy (rate limited). Please try again in a few seconds.'
            }
          };
        }
        if (status === 503 || !json || typeof json !== 'object') {
          return { networkError: true, status: status, error: (json && json.error) || 'Backend unavailable' };
        }
        state.online = true;
        return { networkError: false, status: status, data: json };
      });
    }).catch(function (err) {
      state.online = false;
      return { networkError: true, error: err && err.message ? err.message : 'Network error' };
    });
  }

  // ---------------------------------------------------------------------------
  // Account & Auth SDK Methods
  // ---------------------------------------------------------------------------

  function init(opts) {
    var cfg = opts || {};
    if (typeof cfg.apiBase === 'string') {
      state.apiBase = cfg.apiBase.replace(/\/+$/, '');
    }
    state.token = loadStoredToken();

    return apiRequest('/api/auth', { method: 'GET' }).then(function (res) {
      state.initialized = true;
      if (!res.networkError && res.data && res.data.ok && res.data.dbAvailable !== false) {
        state.online = true;
        setCurrentUser(res.data.authenticated ? res.data.user : null);
        return {
          ok: true,
          online: true,
          authenticated: Boolean(state.user),
          user: state.user
        };
      }
      // Offline fallback
      state.online = false;
      var savedUsername = storageGetJson(OFFLINE_SESSION_KEY, null);
      if (savedUsername) {
        var users = loadOfflineUsers();
        var rec = users[String(savedUsername).toLowerCase()];
        if (rec) {
          setCurrentUser(rec.profile);
          return { ok: true, online: false, authenticated: true, user: state.user };
        }
      }
      setCurrentUser(null);
      return { ok: true, online: false, authenticated: false, user: null };
    });
  }

  function registerImpl(action, username, password, guestData) {
    var payload = {
      action: action,
      username: username,
      password: password
    };
    if (guestData && typeof guestData === 'object') {
      payload.guestData = guestData;
    }

    return apiRequest('/api/auth', { method: 'POST', body: payload }).then(function (res) {
      if (!res.networkError) {
        if (res.data && res.data.ok) {
          if (res.data.token) setStoredToken(res.data.token);
          setCurrentUser(res.data.user);
          return { ok: true, online: true, user: res.data.user, token: res.data.token };
        }
        return { ok: false, online: true, error: (res.data && res.data.error) || 'Registration failed', status: res.status };
      }

      if (isOnlineHttpOrigin()) {
        return {
          ok: false,
          online: false,
          status: res.status || 0,
          error: 'Could not reach the OpenVoxel account server. Please try again in a moment.'
        };
      }

      // Offline fallback account creation (file: / standalone offline mode only)
      var cleanName = String(username || '').trim();
      if (!/^[A-Za-z0-9_]{3,20}$/.test(cleanName)) {
        return { ok: false, online: false, error: 'Username must be 3-20 alphanumeric/underscore characters' };
      }
      if (!password || String(password).length < 6) {
        return { ok: false, online: false, error: 'Password must be at least 6 characters' };
      }
      var users = loadOfflineUsers();
      var key = cleanName.toLowerCase();
      if (users[key]) {
        return { ok: false, online: false, error: 'Username is already taken (offline)' };
      }
      var now = Date.now();
      var gd = guestData && typeof guestData === 'object' ? guestData : {};
      var xp = Number(gd.xp) || 0;
      var profile = {
        id: 'local_' + randomCode(8).toLowerCase(),
        username: cleanName,
        friendCode: 'OV-' + randomCode(4),
        bio: gd.bio || '',
        avatarSkin: gd.avatarSkin || gd.avatar_skin || 'steve',
        cosmetics: gd.cosmetics || {},
        shop: gd.shop || { owned: [] },
        stats: gd.stats || {},
        coins: Number(gd.coins) || 0,
        xp: xp,
        level: computeLevel(xp),
        createdAt: now,
        lastSeenAt: now,
        currentRoom: gd.currentRoom || '',
        offline: true
      };
      return hashOfflinePassword(password).then(function (cred) {
        users[key] = {
          passwordHash: cred.hash,
          passwordSalt: cred.salt,
          profile: profile,
          friends: []
        };
        saveOfflineUsers(users);
        storageSetJson(OFFLINE_SESSION_KEY, key);
        setCurrentUser(profile);
        return { ok: true, online: false, user: profile };
      });
    });
  }

  function register(username, password, guestData) {
    if (username && typeof username === 'object') {
      return registerImpl('register', username.username, username.password, username.guestData);
    }
    return registerImpl('register', username, password, guestData);
  }

  function guestUpgrade(username, password, guestData) {
    if (username && typeof username === 'object') {
      return registerImpl('guest_upgrade', username.username, username.password, username.guestData);
    }
    return registerImpl('guest_upgrade', username, password, guestData);
  }

  function login(username, password) {
    if (username && typeof username === 'object') {
      password = username.password;
      username = username.username;
    }
    return apiRequest('/api/auth', {
      method: 'POST',
      body: { action: 'login', username: username, password: password }
    }).then(function (res) {
      if (!res.networkError) {
        if (res.data && res.data.ok) {
          if (res.data.token) setStoredToken(res.data.token);
          setCurrentUser(res.data.user);
          return { ok: true, online: true, user: res.data.user, token: res.data.token };
        }
        return { ok: false, online: true, error: (res.data && res.data.error) || 'Invalid credentials', status: res.status };
      }

      if (isOnlineHttpOrigin()) {
        return {
          ok: false,
          online: false,
          status: res.status || 0,
          error: 'Could not reach the OpenVoxel account server. Please try again in a moment.'
        };
      }

      // Offline fallback login (salted PBKDF2/hash verification; auto-migrates legacy records)
      var users = loadOfflineUsers();
      var key = String(username || '').trim().toLowerCase();
      var rec = users[key];
      if (!rec) {
        return { ok: false, online: false, error: 'Invalid username or password' };
      }
      var passInput = String(password || '');
      if (rec.passwordHash && rec.passwordSalt) {
        return hashOfflinePassword(passInput, rec.passwordSalt).then(function (derived) {
          if (!constantTimeStrEq(derived.hash, rec.passwordHash)) {
            return { ok: false, online: false, error: 'Invalid username or password' };
          }
          rec.profile.lastSeenAt = Date.now();
          saveOfflineUsers(users);
          storageSetJson(OFFLINE_SESSION_KEY, key);
          setCurrentUser(rec.profile);
          return { ok: true, online: false, user: rec.profile };
        });
      }
      if (typeof rec.password === 'string' && constantTimeStrEq(rec.password, passInput)) {
        return hashOfflinePassword(passInput).then(function (cred) {
          delete rec.password;
          rec.passwordHash = cred.hash;
          rec.passwordSalt = cred.salt;
          rec.profile.lastSeenAt = Date.now();
          saveOfflineUsers(users);
          storageSetJson(OFFLINE_SESSION_KEY, key);
          setCurrentUser(rec.profile);
          return { ok: true, online: false, user: rec.profile };
        });
      }
      return { ok: false, online: false, error: 'Invalid username or password' };
    });
  }

  function logout() {
    return apiRequest('/api/auth', {
      method: 'POST',
      body: { action: 'logout' }
    }).then(function () {
      setStoredToken(null);
      storageSetJson(OFFLINE_SESSION_KEY, null);
      state.friends = [];
      setCurrentUser(null);
      return { ok: true };
    });
  }

  // ---------------------------------------------------------------------------
  // Profile & Friends SDK Methods
  // ---------------------------------------------------------------------------

  function getProfile() {
    return apiRequest('/api/profile', { method: 'GET' }).then(function (res) {
      if (!res.networkError && res.data && res.data.ok) {
        if (res.data.user) setCurrentUser(res.data.user);
        state.friends = Array.isArray(res.data.friends) ? res.data.friends : [];
        state.pendingRequests = Array.isArray(res.data.pendingRequests) ? res.data.pendingRequests : [];
        return {
          ok: true,
          online: true,
          user: state.user,
          friends: state.friends,
          pendingRequests: state.pendingRequests
        };
      }
      if (!res.networkError) {
        return { ok: false, online: true, error: (res.data && res.data.error) || 'Not signed in', status: res.status };
      }
      if (!state.user) {
        return { ok: false, online: false, error: 'Not signed in' };
      }
      var users = loadOfflineUsers();
      var rec = users[state.user.username.toLowerCase()];
      var friends = rec && Array.isArray(rec.friends) ? rec.friends : [];
      state.friends = friends;
      state.pendingRequests = [];
      return { ok: true, online: false, user: state.user, friends: friends, pendingRequests: [] };
    });
  }

  function lookupByFriendCode(code) {
    var cleanCode = String(code || '').trim().toUpperCase();
    return apiRequest('/api/profile?code=' + encodeURIComponent(cleanCode), { method: 'GET' }).then(function (res) {
      if (!res.networkError) {
        if (res.data && res.data.ok) {
          return { ok: true, online: true, player: res.data.player };
        }
        return { ok: false, online: true, error: (res.data && res.data.error) || 'Player not found', status: res.status };
      }
      var users = loadOfflineUsers();
      var keys = Object.keys(users);
      for (var i = 0; i < keys.length; i++) {
        var p = users[keys[i]].profile;
        if (p && p.friendCode && p.friendCode.toUpperCase() === cleanCode) {
          return { ok: true, online: false, player: p };
        }
      }
      return { ok: false, online: false, error: 'Player not found' };
    });
  }

  function syncProfile(patch) {
    var body = Object.assign({ action: 'sync' }, patch || {});
    return apiRequest('/api/profile', { method: 'POST', body: body }).then(function (res) {
      if (!res.networkError) {
        if (res.data && res.data.ok) {
          if (res.data.user) setCurrentUser(res.data.user);
          return { ok: true, online: true, user: res.data.user || state.user };
        }
        return { ok: false, online: true, error: (res.data && res.data.error) || 'Sync failed', status: res.status };
      }
      if (!state.user) {
        return { ok: false, online: false, error: 'Not signed in' };
      }
      var users = loadOfflineUsers();
      var key = state.user.username.toLowerCase();
      var rec = users[key];
      if (!rec) return { ok: false, online: false, error: 'Offline user missing' };
      var p = Object.assign({}, rec.profile);
      if (patch.bio !== undefined) p.bio = String(patch.bio).slice(0, 280);
      if (patch.avatarSkin !== undefined || patch.avatar_skin !== undefined) {
        p.avatarSkin = patch.avatarSkin !== undefined ? patch.avatarSkin : patch.avatar_skin;
      }
      if (patch.cosmetics !== undefined) p.cosmetics = patch.cosmetics;
      if (patch.shop !== undefined) p.shop = patch.shop;
      if (patch.stats !== undefined) p.stats = patch.stats;
      if (patch.coins !== undefined) p.coins = Math.max(0, Math.floor(Number(patch.coins) || 0));
      if (patch.xp !== undefined) {
        p.xp = Math.max(0, Math.floor(Number(patch.xp) || 0));
        p.level = computeLevel(p.xp);
      }
      if (patch.currentRoom !== undefined || patch.current_room !== undefined) {
        p.currentRoom = String(patch.currentRoom !== undefined ? patch.currentRoom : patch.current_room || '').toUpperCase();
      }
      p.lastSeenAt = Date.now();
      rec.profile = p;
      saveOfflineUsers(users);
      setCurrentUser(p);
      return { ok: true, online: false, user: p };
    });
  }

  function heartbeat(currentRoom) {
    if (!state.user) return Promise.resolve({ ok: false, error: 'Not signed in' });
    return syncProfile({ action: 'heartbeat', currentRoom: currentRoom || '' });
  }

  function normalizeClientFriendCode(raw) {
    var s = String(raw || '').trim().toUpperCase().replace(/[\s_]+/g, '-').replace(/[^A-Z0-9-]/g, '');
    s = s.replace(/-+/g, '-').replace(/^-+|-+$/g, '');
    if (!s) return '';
    if (s.indexOf('OV-') === 0) return s.slice(0, 16);
    if (/^OV[A-Z0-9]{4,8}$/.test(s)) return ('OV-' + s.slice(2)).slice(0, 16);
    if (/^[A-Z0-9]{4,8}$/.test(s)) return 'OV-' + s;
    return s.slice(0, 16);
  }

  function triggerLivePresenceRefresh() {
    if (MC.Presence && typeof MC.Presence.fetchDelta === 'function') {
      try { MC.Presence.fetchDelta(); } catch (_) {}
    }
  }

  function addFriendByCode(codeOrUsername, opts) {
    var raw = String(codeOrUsername || '').trim();
    if (!raw) return Promise.resolve({ ok: false, error: 'Enter a Friend Code or Username' });
    var o = opts && typeof opts === 'object' ? opts : {};
    var action = o.requireApproval ? 'request_friend' : 'add_friend';
    var looksLikeCode = /^OV[\s_-]?[A-Z0-9]{4,8}$/i.test(raw) || /^[A-Z0-9]{4,8}$/i.test(raw);
    var body = {
      action: action,
      query: raw,
      friendCode: looksLikeCode ? raw : '',
      username: raw.replace(/^@/, '')
    };
    return apiRequest('/api/profile', {
      method: 'POST',
      body: body
    }).then(function (res) {
      if (!res.networkError) {
        if (res.data && res.data.ok) {
          state.friends = Array.isArray(res.data.friends) ? res.data.friends : state.friends;
          state.pendingRequests = Array.isArray(res.data.pendingRequests) ? res.data.pendingRequests : (state.pendingRequests || []);
          triggerLivePresenceRefresh();
          return {
            ok: true,
            online: true,
            pending: Boolean(res.data.pending),
            status: res.data.status || 'accepted',
            friend: res.data.friend,
            friends: state.friends,
            pendingRequests: state.pendingRequests
          };
        }
        return { ok: false, online: true, error: (res.data && res.data.error) || 'Could not add friend', status: res.status };
      }
      if (!state.user) return { ok: false, online: false, error: 'Sign in to add friends' };
      var normalized = normalizeClientFriendCode(raw);
      var unameLower = raw.replace(/^@/, '').toLowerCase();
      var users = loadOfflineUsers();
      var target = null;
      var keys = Object.keys(users);
      for (var i = 0; i < keys.length; i++) {
        var prof = users[keys[i]] && users[keys[i]].profile;
        if (!prof) continue;
        if ((normalized && prof.friendCode === normalized) || (prof.username && prof.username.toLowerCase() === unameLower)) {
          target = prof;
          break;
        }
      }
      if (!target) return { ok: false, online: false, error: 'Player not found (offline)' };
      if (target.id === state.user.id) return { ok: false, online: false, error: 'Cannot add yourself' };
      var meRec = users[state.user.username.toLowerCase()];
      meRec.friends = meRec.friends || [];
      if (!meRec.friends.some(function (f) { return f.id === target.id; })) {
        meRec.friends.push({
          id: target.id,
          username: target.username,
          friendCode: target.friendCode,
          xp: target.xp || 0,
          level: target.level || 1,
          cosmetics: target.cosmetics || {},
          online: true,
          currentRoom: target.currentRoom || ''
        });
      }
      saveOfflineUsers(users);
      state.friends = meRec.friends;
      return { ok: true, online: false, friend: target, friends: meRec.friends, pendingRequests: [] };
    });
  }

  function requestFriend(codeOrUsername) {
    return addFriendByCode(codeOrUsername, { requireApproval: true });
  }

  function respondFriendRequest(action, friendIdOrUsername) {
    var val = String(friendIdOrUsername || '').trim();
    if (!val) return Promise.resolve({ ok: false, error: 'Friend target is required' });
    var payload = { action: action };
    if (/^OV[\s_-]?[A-Z0-9]{4,8}$/i.test(val)) payload.friendCode = val;
    else if (val.indexOf('u_') === 0 || val.length > 20) payload.friendId = val;
    else { payload.friendId = val; payload.username = val; }
    return apiRequest('/api/profile', { method: 'POST', body: payload }).then(function (res) {
      if (!res.networkError && res.data && res.data.ok) {
        state.friends = Array.isArray(res.data.friends) ? res.data.friends : state.friends;
        state.pendingRequests = Array.isArray(res.data.pendingRequests) ? res.data.pendingRequests : [];
        triggerLivePresenceRefresh();
        return { ok: true, online: true, friends: state.friends, pendingRequests: state.pendingRequests };
      }
      return { ok: false, online: !res.networkError, error: (res.data && res.data.error) || 'Could not update friend request' };
    });
  }

  function acceptFriendRequest(friendIdOrUsername) {
    return respondFriendRequest('accept_friend', friendIdOrUsername);
  }

  function declineFriendRequest(friendIdOrUsername) {
    return respondFriendRequest('decline_friend', friendIdOrUsername);
  }

  function removeFriend(friendIdOrCode) {
    var payload = { action: 'remove_friend' };
    var val = String(friendIdOrCode || '').trim();
    if (val.toUpperCase().indexOf('OV-') === 0) payload.friendCode = val;
    else payload.friendId = val;

    return apiRequest('/api/profile', { method: 'POST', body: payload }).then(function (res) {
      if (!res.networkError) {
        if (res.data && res.data.ok) {
          state.friends = Array.isArray(res.data.friends) ? res.data.friends : [];
          return { ok: true, online: true, friends: state.friends };
        }
        return { ok: false, online: true, error: (res.data && res.data.error) || 'Failed to remove friend' };
      }
      if (!state.user) return { ok: false, online: false, error: 'Not signed in' };
      var users = loadOfflineUsers();
      var meRec = users[state.user.username.toLowerCase()];
      if (meRec && Array.isArray(meRec.friends)) {
        meRec.friends = meRec.friends.filter(function (f) {
          return f.id !== val && f.friendCode !== val.toUpperCase();
        });
        saveOfflineUsers(users);
        state.friends = meRec.friends;
      }
      return { ok: true, online: false, friends: state.friends };
    });
  }

  function getFriends() {
    return getProfile().then(function (res) {
      if (res.ok) return { ok: true, online: res.online, friends: res.friends || [] };
      return { ok: false, online: res.online, friends: [], error: res.error };
    });
  }

  // ---------------------------------------------------------------------------
  // Community Gallery SDK Methods
  // ---------------------------------------------------------------------------

  function listGallery(opts) {
    var cfg = opts || {};
    var qs = [];
    if (cfg.kind && cfg.kind !== 'all') qs.push('kind=' + encodeURIComponent(cfg.kind));
    if (cfg.sort) qs.push('sort=' + encodeURIComponent(cfg.sort));
    if (cfg.q) qs.push('q=' + encodeURIComponent(cfg.q));
    if (cfg.limit) qs.push('limit=' + encodeURIComponent(String(cfg.limit)));
    var url = '/api/gallery' + (qs.length ? '?' + qs.join('&') : '');

    return apiRequest(url, { method: 'GET' }).then(function (res) {
      if (!res.networkError && res.data && res.data.ok) {
        return { ok: true, online: true, items: res.data.items || [], total: res.data.total || 0 };
      }
      var items = loadOfflineGallery().slice();
      if (cfg.kind && cfg.kind !== 'all') {
        items = items.filter(function (i) { return i.kind === cfg.kind; });
      }
      if (cfg.q) {
        var needle = String(cfg.q).toLowerCase();
        items = items.filter(function (i) {
          var hay = (i.title + ' ' + i.description + ' ' + i.authorName + ' ' + (i.tags || []).join(' ')).toLowerCase();
          return hay.indexOf(needle) !== -1;
        });
      }
      if (cfg.sort === 'newest') {
        items.sort(function (a, b) { return (b.createdAt || 0) - (a.createdAt || 0); });
      } else {
        items.sort(function (a, b) { return ((b.likes || 0) - (a.likes || 0)) || ((b.downloads || 0) - (a.downloads || 0)); });
      }
      return { ok: true, online: false, items: items, total: items.length };
    });
  }

  function publishToGallery(item) {
    var body = Object.assign({ action: 'publish' }, item || {});
    if (!body.authorName && state.user) body.authorName = state.user.username;

    return apiRequest('/api/gallery', { method: 'POST', body: body }).then(function (res) {
      if (!res.networkError) {
        if (res.data && res.data.ok) {
          return { ok: true, online: true, item: res.data.item };
        }
        return { ok: false, online: true, error: (res.data && res.data.error) || 'Publish failed' };
      }
      var items = loadOfflineGallery();
      var created = {
        id: 'local_gal_' + randomCode(6).toLowerCase(),
        kind: body.kind === 'skin' ? 'skin' : 'blueprint',
        title: String(body.title || 'Untitled').slice(0, 80),
        description: String(body.description || '').slice(0, 280),
        authorId: state.user ? state.user.id : 'guest',
        authorName: body.authorName || (state.user ? state.user.username : 'Guest'),
        payload: body.payload,
        tags: Array.isArray(body.tags) ? body.tags : String(body.tags || '').split(',').map(function (t) { return t.trim(); }).filter(Boolean),
        likes: 0,
        downloads: 0,
        createdAt: Date.now()
      };
      items.unshift(created);
      storageSetJson(OFFLINE_GALLERY_KEY, items);
      return { ok: true, online: false, item: created };
    });
  }

  function likeGalleryItem(id) {
    return apiRequest('/api/gallery', { method: 'POST', body: { action: 'like', id: id } }).then(function (res) {
      if (!res.networkError && res.data && res.data.ok) {
        return { ok: true, online: true, id: id, likes: res.data.likes, item: res.data.item };
      }
      if (!res.networkError) {
        return { ok: false, online: true, error: (res.data && res.data.error) || 'Like failed' };
      }
      var items = loadOfflineGallery();
      var target = items.find(function (i) { return i.id === id; });
      if (!target) return { ok: false, online: false, error: 'Item not found' };
      target.likes = (target.likes || 0) + 1;
      storageSetJson(OFFLINE_GALLERY_KEY, items);
      return { ok: true, online: false, id: id, likes: target.likes, item: target };
    });
  }

  function downloadGalleryItem(id) {
    return apiRequest('/api/gallery', { method: 'POST', body: { action: 'download', id: id } }).then(function (res) {
      if (!res.networkError && res.data && res.data.ok) {
        return { ok: true, online: true, id: id, downloads: res.data.downloads, item: res.data.item };
      }
      var items = loadOfflineGallery();
      var target = items.find(function (i) { return i.id === id; });
      if (!target) return { ok: false, online: false, error: 'Item not found' };
      target.downloads = (target.downloads || 0) + 1;
      storageSetJson(OFFLINE_GALLERY_KEY, items);
      return { ok: true, online: false, id: id, downloads: target.downloads, item: target };
    });
  }

  // ---------------------------------------------------------------------------
  // Leaderboards SDK Methods
  // ---------------------------------------------------------------------------

  function getLeaderboard(metric, opts) {
    var m = metric || 'blocksMined';
    var cfg = opts || {};
    var qs = ['metric=' + encodeURIComponent(m)];
    if (cfg.limit) qs.push('limit=' + encodeURIComponent(String(cfg.limit)));
    if (cfg.username) qs.push('username=' + encodeURIComponent(cfg.username));
    else if (state.user && state.user.username) qs.push('username=' + encodeURIComponent(state.user.username));

    return apiRequest('/api/leaderboard?' + qs.join('&'), { method: 'GET' }).then(function (res) {
      if (!res.networkError && res.data && res.data.ok) {
        return {
          ok: true,
          online: true,
          metric: res.data.metric,
          entries: res.data.entries || [],
          total: res.data.total || 0,
          currentUserRank: res.data.currentUserRank || null
        };
      }
      var rows = loadOfflineLeaderboard().slice();
      rows.sort(function (a, b) {
        var sa = (a.stats && Number(a.stats[m])) || 0;
        var sb = (b.stats && Number(b.stats[m])) || 0;
        return (sb - sa) || ((b.xp || 0) - (a.xp || 0));
      });
      var entries = rows.slice(0, 50).map(function (r, idx) {
        return Object.assign({}, r, {
          rank: idx + 1,
          score: (r.stats && Number(r.stats[m])) || 0
        });
      });
      var curName = cfg.username || (state.user && state.user.username) || '';
      var myRank = curName ? (entries.find(function (e) { return e.username === curName; }) || null) : null;
      return { ok: true, online: false, metric: m, entries: entries, total: entries.length, currentUserRank: myRank };
    });
  }

  function submitStats(stats) {
    var body = Object.assign({}, stats || {});
    if (!body.username && state.user) body.username = state.user.username;

    return apiRequest('/api/leaderboard', { method: 'POST', body: body }).then(function (res) {
      if (!res.networkError) {
        if (res.data && res.data.ok) {
          if (state.user && res.data.entry && res.data.entry.stats && typeof res.data.entry.stats === 'object') {
            state.user.stats = Object.assign({}, state.user.stats || {}, res.data.entry.stats);
            if (typeof res.data.entry.xp === 'number') state.user.xp = res.data.entry.xp;
            if (typeof res.data.entry.level === 'number') state.user.level = res.data.entry.level;
          }
          return { ok: true, online: true, entry: res.data.entry };
        }
        return { ok: false, online: true, error: (res.data && res.data.error) || 'Stat submit failed' };
      }
      var name = body.username || (state.user && state.user.username) || 'Player';
      var rows = loadOfflineLeaderboard();
      var idx = rows.findIndex(function (r) { return r.username.toLowerCase() === name.toLowerCase(); });
      var prev = idx >= 0 ? rows[idx] : null;
      var prevStats = (prev && prev.stats) || {};
      var src = body.stats || body;
      var isDelta = body.mode === 'delta';
      var blocksMined = isDelta ? ((Number(prevStats.blocksMined) || 0) + (Number(src.blocksMined) || 0)) : (Number(src.blocksMined) || 0);
      var mobsSlain = isDelta ? ((Number(prevStats.mobsSlain) || 0) + (Number(src.mobsSlain || src.mobsKilled) || 0)) : (Number(src.mobsSlain || src.mobsKilled) || 0);
      var bossesDefeated = isDelta ? ((Number(prevStats.bossesDefeated) || 0) + (Number(src.bossesDefeated || src.bossesKilled) || 0)) : (Number(src.bossesDefeated || src.bossesKilled) || 0);
      var coins = src.coins !== undefined ? (Number(src.coins) || 0) : (Number(prevStats.coins) || 0);
      var minigameWins = isDelta ? ((Number(prevStats.minigameWins) || 0) + (Number(src.minigameWins) || 0)) : (Number(src.minigameWins) || 0);
      var advancements = Math.max(Number(prevStats.advancements) || 0, Number(src.advancements) || 0);
      var xp = isDelta ? Math.max(Number(prev && prev.xp) || 0, Number(src.xp) || 0) : (Number(src.xp) || 0);
      var level = computeLevel(xp);
      var rec = {
        playerKey: state.user ? ('u:' + state.user.id) : ('g:' + name.toLowerCase()),
        username: name,
        xp: xp,
        level: level,
        badge: computeBadge(level, bossesDefeated, minigameWins),
        stats: {
          blocksMined: blocksMined,
          mobsSlain: mobsSlain,
          bossesDefeated: bossesDefeated,
          coins: coins,
          minigameWins: minigameWins,
          advancements: advancements
        },
        updatedAt: Date.now()
      };
      if (idx >= 0) rows[idx] = rec;
      else rows.push(rec);
      storageSetJson(OFFLINE_LEADERBOARD_KEY, rows);
      return { ok: true, online: false, entry: rec };
    });
  }

  function listPublicRooms() {
    return apiRequest('/api/rooms', { method: 'GET' }).then(function (res) {
      if (!res.networkError && res.data && res.data.ok) {
        return { ok: true, online: true, rooms: res.data.rooms || [] };
      }
      return { ok: true, online: false, rooms: [] };
    });
  }

  function createOnlineRoom(opts) {
    return apiRequest('/api/rooms', { method: 'POST', body: opts || {} }).then(function (res) {
      if (!res.networkError && res.data && res.data.ok) {
        return { ok: true, online: true, room: res.data };
      }
      return {
        ok: false,
        online: !res.networkError,
        error: (res.data && res.data.error) || res.error || 'Could not create online room'
      };
    });
  }

  // ---------------------------------------------------------------------------
  // Multiplayer Mini-Games Engine (MC.Platform.MiniGames)
  // ---------------------------------------------------------------------------

  function safeSetBlock(world, x, y, z, id, meta) {
    if (!world || typeof world.setBlock !== 'function') return;
    var ix = Math.floor(x);
    var iy = Math.floor(y);
    var iz = Math.floor(z);
    if (iy < 0 || iy >= 127) return;
    if (typeof world._ensureChunkGenerated === 'function' && typeof world.getChunkAt === 'function') {
      if (!world.getChunkAt(ix, iz)) {
        world._ensureChunkGenerated(ix >> 4, iz >> 4);
      }
    }
    world.setBlock(ix, iy, iz, id, meta || 0, {
      recordMod: true,
      ensureChunk: true,
      skipRelight: true,
      triggerFluid: false
    });
  }

  function safeSetChestLoot(world, x, y, z, itemsList) {
    if (!world || typeof world.setBlockEntity !== 'function') return;
    var chest = (MC.Chest && typeof MC.Chest.create === 'function')
      ? MC.Chest.create()
      : { type: 'chest', slots: new Array(27).fill(null) };
    for (var i = 0; i < itemsList.length && i < chest.slots.length; i++) {
      var entry = itemsList[i];
      if (!entry) continue;
      chest.slots[i] = {
        id: entry.id,
        count: entry.count || 1,
        enchants: entry.enchants || undefined
      };
    }
    world.setBlockEntity(Math.floor(x), Math.floor(y), Math.floor(z), chest);
  }

  function safeSetSignText(world, x, y, z, lines) {
    if (!world || typeof world.setBlockEntity !== 'function') return;
    var normalized = [
      String(lines[0] || '').slice(0, 20),
      String(lines[1] || '').slice(0, 20),
      String(lines[2] || '').slice(0, 20),
      String(lines[3] || '').slice(0, 20)
    ];
    world.setBlockEntity(Math.floor(x), Math.floor(y), Math.floor(z), {
      type: 'sign',
      lines: normalized
    });
  }

  function equipInventoryItem(player, slotIdx, itemId, count, enchants) {
    if (!player) return false;
    var inv = player.inventory || player;
    if (typeof inv.setSlot === 'function') {
      inv.setSlot(slotIdx, { id: itemId, count: count || 1, enchants: enchants || undefined });
      if (typeof inv.setSelectedSlot === 'function') inv.setSelectedSlot(slotIdx);
      return true;
    }
    if (Array.isArray(inv.slots)) {
      inv.slots[slotIdx] = { id: itemId, count: count || 1, enchants: enchants || undefined };
      inv.selectedSlot = slotIdx;
      return true;
    }
    return false;
  }

  function awardCoinsReward(playerId, amount, onAwardCoins) {
    if (typeof onAwardCoins === 'function') {
      try { onAwardCoins(playerId, amount); } catch (_) {}
    }
    if (state.user && (state.user.id === playerId || state.user.username === playerId || playerId === 'local')) {
      var nextCoins = (Number(state.user.coins) || 0) + amount;
      var nextStats = Object.assign({}, state.user.stats || {});
      nextStats.minigameWins = (Number(nextStats.minigameWins) || 0) + 1;
      syncProfile({ coins: nextCoins, stats: nextStats }).catch(function () {});
    }
  }

  function normalizePlayerList(players) {
    if (!Array.isArray(players) || players.length === 0) {
      return [{ id: 'p1', name: 'Player 1' }, { id: 'p2', name: 'Player 2' }];
    }
    return players.map(function (p, idx) {
      if (typeof p === 'string') return { id: p, name: p };
      return {
        id: String((p && (p.id || p.peerId || p.name)) || ('p' + (idx + 1))),
        name: String((p && (p.name || p.username || p.id)) || ('Player ' + (idx + 1))),
        ref: p
      };
    });
  }

  /**
   * Spleef Arena Builder & Match Controller
   * Generates a 3-layer 21x21 Snow Block arena with glowing Lantern rim above a Lava pit.
   */
  function buildSpleefArena(world, ox, oy, oz, opts) {
    var cfg = opts || {};
    var cx = Math.floor(ox || 0);
    var cy = Math.max(8, Math.min(92, Math.floor(oy || 64)));
    var cz = Math.floor(oz || 0);

    var AIR = blk('AIR', 0);
    var SNOW = blk('SNOW', 9);
    var LAVA = blk('LAVA', 13);
    var OBSIDIAN = blk('OBSIDIAN', 43);
    var STONE_BRICKS = blk('STONE_BRICKS', 79);
    var GLASS = blk('GLASS', 33);
    var LANTERN = blk('LANTERN', 91);
    var DIAMOND_SHOVEL = itm('DIAMOND_SHOVEL', 121);

    var HALF = 10; // 21x21 interior: -10..+10
    var RIM = HALF + 1; // 11
    var lavaY = cy + 1;
    var layers = [cy + 5, cy + 11, cy + 17];
    var topClearY = layers[2] + 5;
    var blocksPlaced = 0;

    // 1. Clear arena volume & construct Obsidian basin + Lava floor
    for (var y = cy; y <= topClearY; y++) {
      for (var dz = -RIM; dz <= RIM; dz++) {
        for (var dx = -RIM; dx <= RIM; dx++) {
          var isEdge = Math.abs(dx) === RIM || Math.abs(dz) === RIM;
          if (y === cy) {
            safeSetBlock(world, cx + dx, y, cz + dz, OBSIDIAN, 0);
            blocksPlaced++;
          } else if (y === lavaY) {
            safeSetBlock(world, cx + dx, y, cz + dz, isEdge ? OBSIDIAN : LAVA, 0);
            blocksPlaced++;
          } else if (isEdge) {
            var isWallStone = (y === layers[0] || y === layers[1] || y === layers[2]);
            var wallId = isWallStone ? STONE_BRICKS : ((y <= layers[2] + 3) ? GLASS : AIR);
            safeSetBlock(world, cx + dx, y, cz + dz, wallId, 0);
            if (wallId !== AIR) blocksPlaced++;
          } else {
            safeSetBlock(world, cx + dx, y, cz + dz, AIR, 0);
          }
        }
      }
    }

    // 2. Build 3 distinct 21x21 Snow layers + glowing Lantern rim on each layer
    for (var li = 0; li < layers.length; li++) {
      var ly = layers[li];
      for (var sz = -HALF; sz <= HALF; sz++) {
        for (var sx = -HALF; sx <= HALF; sx++) {
          safeSetBlock(world, cx + sx, ly, cz + sz, SNOW, 0);
          blocksPlaced++;
        }
      }
      // Lantern rim every 4 blocks + corners on rim ledge (ly + 1)
      for (var r = -RIM; r <= RIM; r += 5) {
        safeSetBlock(world, cx + r, ly + 1, cz - RIM, LANTERN, 0);
        safeSetBlock(world, cx + r, ly + 1, cz + RIM, LANTERN, 0);
        safeSetBlock(world, cx - RIM, ly + 1, cz + r, LANTERN, 0);
        safeSetBlock(world, cx + RIM, ly + 1, cz + r, LANTERN, 0);
        blocksPlaced += 4;
      }
    }

    // 3. Compute spawn ring on the top Snow layer
    var topSpawnY = layers[2] + 1.05;
    var spawnPoints = [];
    var ringCount = 8;
    for (var sp = 0; sp < ringCount; sp++) {
      var angle = (sp / ringCount) * Math.PI * 2;
      spawnPoints.push({
        x: cx + Math.round(Math.cos(angle) * 7) + 0.5,
        y: topSpawnY,
        z: cz + Math.round(Math.sin(angle) * 7) + 0.5
      });
    }

    var roster = normalizePlayerList(cfg.players);
    var aliveIds = roster.map(function (p) { return p.id; });
    var eliminated = [];
    var winner = null;
    var rewardPaid = false;
    var matchState = 'active';
    var rewardCoins = 200;

    function equipPlayer(playerObj) {
      return equipInventoryItem(playerObj, 0, DIAMOND_SHOVEL, 1, { efficiency: 5 });
    }

    // Auto-equip any live player references passed in opts.players
    for (var pi = 0; pi < roster.length; pi++) {
      if (roster[pi].ref && typeof roster[pi].ref === 'object') {
        equipPlayer(roster[pi].ref);
      }
    }

    var match = {
      mode: 'spleef',
      name: 'Spleef Arena',
      origin: { x: cx, y: cy, z: cz },
      arenaSize: 21,
      layers: layers.slice(),
      lavaY: lavaY,
      bounds: {
        minX: cx - HALF,
        maxX: cx + HALF,
        minY: cy,
        maxY: topClearY,
        minZ: cz - HALF,
        maxZ: cz + HALF
      },
      blocksPlaced: blocksPlaced,
      spawnPoints: spawnPoints,
      rewardCoins: rewardCoins,
      equipItemId: DIAMOND_SHOVEL,
      players: roster,
      equipPlayer: equipPlayer,
      addPlayer: function (id, name, ref) {
        var pid = String(id);
        if (roster.some(function (p) { return p.id === pid; })) return;
        roster.push({ id: pid, name: String(name || pid), ref: ref || null });
        if (matchState === 'active') aliveIds.push(pid);
        if (ref) equipPlayer(ref);
      },
      eliminatePlayer: function (playerId) {
        var pid = String(playerId);
        var idx = aliveIds.indexOf(pid);
        if (idx === -1) return false;
        aliveIds.splice(idx, 1);
        var info = roster.find(function (p) { return p.id === pid; });
        eliminated.push({ id: pid, name: info ? info.name : pid, at: Date.now() });

        if (aliveIds.length === 1 && matchState === 'active') {
          var winId = aliveIds[0];
          var winInfo = roster.find(function (p) { return p.id === winId; });
          winner = {
            id: winId,
            name: winInfo ? winInfo.name : winId,
            rewardCoins: rewardCoins
          };
          matchState = 'finished';
          if (!rewardPaid) {
            rewardPaid = true;
            awardCoinsReward(winId, rewardCoins, cfg.onAwardCoins);
          }
        } else if (aliveIds.length === 0 && matchState === 'active') {
          matchState = 'finished';
        }
        return true;
      },
      checkEliminations: function (playerPositions) {
        var newlyOut = [];
        if (matchState !== 'active' || !Array.isArray(playerPositions)) return newlyOut;
        for (var i = 0; i < playerPositions.length; i++) {
          var pos = playerPositions[i];
          if (!pos) continue;
          var pid = String(pos.id || pos.peerId || pos.name || '');
          if (aliveIds.indexOf(pid) === -1) continue;
          if (typeof pos.y === 'number' && pos.y <= lavaY + 1.15) {
            if (match.eliminatePlayer(pid)) newlyOut.push(pid);
          }
        }
        return newlyOut;
      },
      getStatus: function () {
        return {
          mode: 'spleef',
          state: matchState,
          layers: layers.slice(),
          lavaY: lavaY,
          alive: aliveIds.slice(),
          aliveCount: aliveIds.length,
          eliminated: eliminated.slice(),
          winner: winner,
          rewardCoins: rewardCoins
        };
      }
    };

    return match;
  }

  /**
   * Build Battle Arena Builder & Match Controller
   * Builds numbered 15x15 walled build plots, picks a random theme from 20 themes,
   * runs a 180s build timer, handles 1-5 star voting, and awards VC prizes.
   */
  function startBuildBattle(world, ox, oy, oz, players, opts) {
    var cfg = opts || {};
    var cx = Math.floor(ox || 0);
    var cy = Math.max(8, Math.min(96, Math.floor(oy || 64)));
    var cz = Math.floor(oz || 0);

    var AIR = blk('AIR', 0);
    var CONCRETE_WHITE = blk('CONCRETE_WHITE', 219);
    var STONE_BRICKS = blk('STONE_BRICKS', 79);
    var LANTERN = blk('LANTERN', 91);
    var OAK_SIGN = blk('OAK_SIGN', 94);
    var WOOL_YELLOW = blk('WOOL_YELLOW', 215);

    var roster = normalizePlayerList(players);
    var PLOT_INNER = 15; // 15x15 buildable interior
    var WALL_HEIGHT = 4;
    var PLOT_STRIDE = PLOT_INNER + 4; // 19 blocks center-to-center (2-block wall + walkway)
    var durationSec = Number(cfg.durationSec) > 0 ? Number(cfg.durationSec) : 180;

    // Pick theme (deterministic if seed provided, explicit if cfg.theme provided)
    var theme = cfg.theme;
    if (!theme) {
      var themeIdx = typeof cfg.seed === 'number'
        ? Math.abs(Math.floor(cfg.seed)) % BUILD_BATTLE_THEMES.length
        : Math.floor(Math.random() * BUILD_BATTLE_THEMES.length);
      theme = BUILD_BATTLE_THEMES[themeIdx];
    }

    var plots = [];
    var blocksPlaced = 0;

    for (var pi = 0; pi < roster.length; pi++) {
      var p = roster[pi];
      var col = pi % 4;
      var row = Math.floor(pi / 4);
      var plotOriginX = cx + col * PLOT_STRIDE;
      var plotOriginZ = cz + row * PLOT_STRIDE;
      var plotNum = pi + 1;

      // Exterior bounds: -1..15 (17x17 outer frame enclosing 15x15 interior 0..14)
      for (var dz = -1; dz <= PLOT_INNER; dz++) {
        for (var dx = -1; dx <= PLOT_INNER; dx++) {
          var isWall = (dx === -1 || dx === PLOT_INNER || dz === -1 || dz === PLOT_INNER);
          var wx = plotOriginX + dx;
          var wz = plotOriginZ + dz;

          if (isWall) {
            safeSetBlock(world, wx, cy, wz, STONE_BRICKS, 0);
            blocksPlaced++;
            for (var wy = 1; wy <= WALL_HEIGHT; wy++) {
              // Entrance opening centered on +Z wall (dz === PLOT_INNER, dx in 6..8)
              var isGate = (dz === PLOT_INNER && dx >= 6 && dx <= 8 && wy <= 3);
              safeSetBlock(world, wx, cy + wy, wz, isGate ? AIR : STONE_BRICKS, 0);
              if (!isGate) blocksPlaced++;
            }
          } else {
            // 15x15 clean build floor + clear airspace
            safeSetBlock(world, wx, cy, wz, CONCRETE_WHITE, 0);
            blocksPlaced++;
            for (var ay = 1; ay <= 12; ay++) {
              safeSetBlock(world, wx, cy + ay, wz, AIR, 0);
            }
          }
        }
      }

      // Corner lanterns atop plot walls
      var corners = [
        [plotOriginX - 1, plotOriginZ - 1],
        [plotOriginX + PLOT_INNER, plotOriginZ - 1],
        [plotOriginX - 1, plotOriginZ + PLOT_INNER],
        [plotOriginX + PLOT_INNER, plotOriginZ + PLOT_INNER]
      ];
      for (var ci = 0; ci < corners.length; ci++) {
        safeSetBlock(world, corners[ci][0], cy + WALL_HEIGHT + 1, corners[ci][1], LANTERN, 0);
        blocksPlaced++;
      }

      // Plot number marker & sign at entrance
      var signX = plotOriginX + 5;
      var signY = cy + 1;
      var signZ = plotOriginZ + PLOT_INNER + 1;
      safeSetBlock(world, signX, cy, signZ, WOOL_YELLOW, 0);
      safeSetBlock(world, signX, signY, signZ, OAK_SIGN, 0);
      safeSetSignText(world, signX, signY, signZ, [
        'PLOT #' + plotNum,
        p.name.slice(0, 16),
        theme.slice(0, 16),
        '15x15 Arena'
      ]);
      blocksPlaced += 2;

      plots.push({
        plotNumber: plotNum,
        playerId: p.id,
        playerName: p.name,
        origin: { x: plotOriginX, y: cy, z: plotOriginZ },
        innerBounds: {
          minX: plotOriginX,
          maxX: plotOriginX + PLOT_INNER - 1,
          minY: cy + 1,
          maxY: cy + 20,
          minZ: plotOriginZ,
          maxZ: plotOriginZ + PLOT_INNER - 1
        },
        spawnPoint: {
          x: plotOriginX + 7.5,
          y: cy + 1.05,
          z: plotOriginZ + 7.5
        },
        votes: {} // voterId -> stars (1..5)
      });
    }

    var phase = 'building'; // 'building' | 'voting' | 'finished'
    var timeRemaining = durationSec;
    var results = null;
    var winner = null;
    var rewardsPaid = false;

    function computeStandings() {
      var list = plots.map(function (pl) {
        var voterIds = Object.keys(pl.votes);
        var sum = 0;
        for (var i = 0; i < voterIds.length; i++) {
          sum += pl.votes[voterIds[i]];
        }
        var avg = voterIds.length > 0 ? Math.round((sum / voterIds.length) * 100) / 100 : 0;
        return {
          plotNumber: pl.plotNumber,
          playerId: pl.playerId,
          playerName: pl.playerName,
          totalStars: sum,
          voteCount: voterIds.length,
          averageStars: avg
        };
      });
      list.sort(function (a, b) {
        return (b.totalStars - a.totalStars) || (b.averageStars - a.averageStars) || (a.plotNumber - b.plotNumber);
      });
      return list;
    }

    var match = {
      mode: 'build_battle',
      name: 'Build Battle',
      theme: theme,
      themes: BUILD_BATTLE_THEMES,
      plotSize: PLOT_INNER,
      durationSec: durationSec,
      plots: plots,
      blocksPlaced: blocksPlaced,
      rewardTiers: [250, 125, 60],
      tick: function (dt) {
        if (phase !== 'building') return phase;
        var step = Math.max(0, Number(dt) || 0);
        timeRemaining = Math.max(0, timeRemaining - step);
        if (timeRemaining <= 0) {
          phase = 'voting';
        }
        return phase;
      },
      startVoting: function () {
        if (phase === 'building') {
          timeRemaining = 0;
          phase = 'voting';
        }
        return phase;
      },
      castVote: function (voterId, plotIndexOrPlayerId, stars) {
        if (phase !== 'voting') {
          return { ok: false, error: 'Voting is only open during the voting phase' };
        }
        var s = Math.max(1, Math.min(5, Math.round(Number(stars) || 1)));
        var plot = null;
        if (typeof plotIndexOrPlayerId === 'number') {
          plot = plots[plotIndexOrPlayerId] || plots.find(function (pl) { return pl.plotNumber === plotIndexOrPlayerId; });
        } else {
          var key = String(plotIndexOrPlayerId);
          plot = plots.find(function (pl) { return pl.playerId === key || pl.playerName === key; });
        }
        if (!plot) return { ok: false, error: 'Target build plot not found' };
        if (String(voterId) === plot.playerId) {
          return { ok: false, error: 'Players cannot vote for their own build' };
        }
        plot.votes[String(voterId)] = s;
        return { ok: true, plotNumber: plot.plotNumber, voterId: String(voterId), stars: s };
      },
      finishVoting: function () {
        phase = 'finished';
        results = computeStandings();
        winner = results.length > 0 ? Object.assign({}, results[0], { rewardCoins: 250 }) : null;
        if (!rewardsPaid) {
          rewardsPaid = true;
          var tiers = [250, 125, 60];
          for (var i = 0; i < Math.min(results.length, tiers.length); i++) {
            results[i].rewardCoins = tiers[i];
            awardCoinsReward(results[i].playerId, tiers[i], cfg.onAwardCoins);
          }
        }
        return {
          ok: true,
          theme: theme,
          winner: winner,
          standings: results
        };
      },
      getLeaderboard: function () {
        return results ? results.slice() : computeStandings();
      },
      getStatus: function () {
        return {
          mode: 'build_battle',
          theme: theme,
          phase: phase,
          timeRemaining: Math.ceil(timeRemaining),
          plotCount: plots.length,
          winner: winner,
          standings: results || computeStandings()
        };
      }
    };

    return match;
  }

  /**
   * Skywars Arena Builder & Match Controller
   * Generates floating spawn islands around a rich central Diamond/Loot island with starter chests.
   */
  function buildSkywarsArena(world, ox, oy, oz, playerCount, opts) {
    var cfg = opts || {};
    var cx = Math.floor(ox || 0);
    var cy = Math.max(20, Math.min(96, Math.floor(oy || 74)));
    var cz = Math.floor(oz || 0);
    var count = Math.max(2, Math.min(12, Math.floor(Number(playerCount) || 4)));

    var AIR = blk('AIR', 0);
    var GRASS = blk('GRASS', 1);
    var DIRT = blk('DIRT', 2);
    var STONE = blk('STONE', 3);
    var OAK_LOG = blk('OAK_LOG', 14);
    var OAK_LEAVES = blk('OAK_LEAVES', 16);
    var DIAMOND_ORE = blk('DIAMOND_ORE', 26);
    var CHEST = blk('CHEST', 31);
    var ENCHANTING_TABLE = blk('ENCHANTING_TABLE', 63);
    var STONE_BRICKS = blk('STONE_BRICKS', 79);
    var LANTERN = blk('LANTERN', 91);
    var GOLD_BLOCK = blk('GOLD_BLOCK', 227);
    var DIAMOND_BLOCK = blk('DIAMOND_BLOCK', 229);
    var DEEPSLATE = blk('DEEPSLATE', 242);

    var IRON_SWORD = itm('IRON_SWORD', 124);
    var DIAMOND_SWORD = itm('DIAMOND_SWORD', 125);
    var IRON_PICKAXE = itm('IRON_PICKAXE', 112);
    var BOW = itm('BOW', 136);
    var ARROW = itm('ARROW', 137);
    var BREAD = itm('BREAD', 135);
    var IRON_HELMET = itm('IRON_HELMET', 146);
    var IRON_CHESTPLATE = itm('IRON_CHESTPLATE', 147);
    var DIAMOND_HELMET = itm('DIAMOND_HELMET', 150);
    var DIAMOND_CHESTPLATE = itm('DIAMOND_CHESTPLATE', 151);
    var DIAMOND_BOOTS = itm('DIAMOND_BOOTS', 153);
    var DIAMOND = itm('DIAMOND', 104);
    var GOLDEN_APPLE = itm('GOLDEN_APPLE', 168);
    var ENDER_PEARL = itm('ENDER_PEARL', 160);
    var COBBLESTONE = blk('COBBLESTONE', 4);
    var OAK_PLANKS = blk('OAK_PLANKS', 15);

    var blocksPlaced = 0;
    var chests = [];
    var voidY = cy - 16;

    // 1. Central Rich Diamond & Loot Island (radius 6)
    var centerRadius = 6;
    for (var dz = -centerRadius; dz <= centerRadius; dz++) {
      for (var dx = -centerRadius; dx <= centerRadius; dx++) {
        var r2 = dx * dx + dz * dz;
        if (r2 > centerRadius * centerRadius) continue;
        var wx = cx + dx;
        var wz = cz + dz;

        var topBlock = r2 <= 4 ? STONE_BRICKS : GRASS;
        safeSetBlock(world, wx, cy, wz, topBlock, 0);
        blocksPlaced++;

        if (r2 <= 25) {
          safeSetBlock(world, wx, cy - 1, wz, r2 <= 4 ? DIAMOND_ORE : DIRT, 0);
          blocksPlaced++;
        }
        if (r2 <= 16) {
          safeSetBlock(world, wx, cy - 2, wz, STONE, 0);
          blocksPlaced++;
        }
        if (r2 <= 9) {
          safeSetBlock(world, wx, cy - 3, wz, DEEPSLATE, 0);
          blocksPlaced++;
        }
        if (r2 <= 2) {
          safeSetBlock(world, wx, cy - 4, wz, DEEPSLATE, 0);
          blocksPlaced++;
        }
      }
    }

    // Center diamond pedestal + enchanting table + 4 high-tier loot chests
    safeSetBlock(world, cx, cy, cz, DIAMOND_BLOCK, 0);
    safeSetBlock(world, cx + 1, cy, cz, GOLD_BLOCK, 0);
    safeSetBlock(world, cx - 1, cy, cz, GOLD_BLOCK, 0);
    safeSetBlock(world, cx, cy, cz + 1, GOLD_BLOCK, 0);
    safeSetBlock(world, cx, cy, cz - 1, GOLD_BLOCK, 0);
    safeSetBlock(world, cx, cy + 1, cz, ENCHANTING_TABLE, 0);
    blocksPlaced += 6;

    var centerChestOffsets = [[3, 0], [-3, 0], [0, 3], [0, -3]];
    var centerLoot = [
      { id: DIAMOND_SWORD, count: 1, enchants: { sharpness: 2 } },
      { id: DIAMOND_CHESTPLATE, count: 1, enchants: { protection: 2 } },
      { id: DIAMOND_HELMET, count: 1 },
      { id: DIAMOND_BOOTS, count: 1 },
      { id: GOLDEN_APPLE, count: 3 },
      { id: ENDER_PEARL, count: 2 },
      { id: BOW, count: 1, enchants: { power: 2 } },
      { id: ARROW, count: 24 },
      { id: DIAMOND, count: 6 }
    ];
    for (var cc = 0; cc < centerChestOffsets.length; cc++) {
      var ccx = cx + centerChestOffsets[cc][0];
      var ccz = cz + centerChestOffsets[cc][1];
      safeSetBlock(world, ccx, cy + 1, ccz, CHEST, cc & 3);
      safeSetChestLoot(world, ccx, cy + 1, ccz, centerLoot);
      chests.push({ tier: 'center', x: ccx, y: cy + 1, z: ccz });
      blocksPlaced++;
    }
    safeSetBlock(world, cx + 4, cy + 1, cz + 4, LANTERN, 0);
    safeSetBlock(world, cx - 4, cy + 1, cz - 4, LANTERN, 0);
    safeSetBlock(world, cx + 4, cy + 1, cz - 4, LANTERN, 0);
    safeSetBlock(world, cx - 4, cy + 1, cz + 4, LANTERN, 0);
    blocksPlaced += 4;

    // 2. Floating Spawn Islands around perimeter
    var ringRadius = Math.max(18, 16 + Math.floor(count * 1.2));
    var islands = [];
    var starterLoot = [
      { id: IRON_SWORD, count: 1 },
      { id: IRON_PICKAXE, count: 1 },
      { id: IRON_HELMET, count: 1 },
      { id: IRON_CHESTPLATE, count: 1 },
      { id: COBBLESTONE, count: 32 },
      { id: OAK_PLANKS, count: 24 },
      { id: BOW, count: 1 },
      { id: ARROW, count: 12 },
      { id: BREAD, count: 6 }
    ];

    for (var i = 0; i < count; i++) {
      var theta = (i / count) * Math.PI * 2;
      var ix = cx + Math.round(Math.cos(theta) * ringRadius);
      var iz = cz + Math.round(Math.sin(theta) * ringRadius);
      var iy = cy + 2;

      // Floating island 5x5 top, tapered stone underside
      for (var idz = -2; idz <= 2; idz++) {
        for (var idx = -2; idx <= 2; idx++) {
          var ir2 = idx * idx + idz * idz;
          if (ir2 > 6) continue;
          safeSetBlock(world, ix + idx, iy, iz + idz, GRASS, 0);
          blocksPlaced++;
          if (ir2 <= 4) {
            safeSetBlock(world, ix + idx, iy - 1, iz + idz, DIRT, 0);
            blocksPlaced++;
          }
          if (ir2 <= 2) {
            safeSetBlock(world, ix + idx, iy - 2, iz + idz, STONE, 0);
            blocksPlaced++;
          }
          if (ir2 === 0) {
            safeSetBlock(world, ix + idx, iy - 3, iz + idz, STONE, 0);
            blocksPlaced++;
          }
        }
      }

      // Small Oak Tree at (ix - 1, iy + 1..4, iz - 1)
      safeSetBlock(world, ix - 1, iy + 1, iz - 1, OAK_LOG, 0);
      safeSetBlock(world, ix - 1, iy + 2, iz - 1, OAK_LOG, 0);
      safeSetBlock(world, ix - 1, iy + 3, iz - 1, OAK_LOG, 0);
      for (var ldz = -1; ldz <= 1; ldz++) {
        for (var ldx = -1; ldx <= 1; ldx++) {
          safeSetBlock(world, ix - 1 + ldx, iy + 4, iz - 1 + ldz, OAK_LEAVES, 0);
          blocksPlaced++;
        }
      }
      safeSetBlock(world, ix - 1, iy + 5, iz - 1, OAK_LEAVES, 0);
      blocksPlaced += 4;

      // Starter Chest + Lantern
      var chestX = ix + 1;
      var chestZ = iz + 1;
      safeSetBlock(world, chestX, iy + 1, chestZ, CHEST, 0);
      safeSetChestLoot(world, chestX, iy + 1, chestZ, starterLoot);
      safeSetBlock(world, ix + 1, iy + 1, iz - 1, LANTERN, 0);
      blocksPlaced += 2;

      chests.push({ tier: 'starter', islandIndex: i, x: chestX, y: iy + 1, z: chestZ });
      islands.push({
        index: i,
        center: { x: ix, y: iy, z: iz },
        spawnPoint: { x: ix + 0.5, y: iy + 1.05, z: iz + 0.5 },
        chestPos: { x: chestX, y: iy + 1, z: chestZ }
      });
    }

    var roster = cfg.players ? normalizePlayerList(cfg.players) : islands.map(function (_, idx) {
      return { id: 'p' + (idx + 1), name: 'Player ' + (idx + 1) };
    });
    var aliveIds = roster.map(function (p) { return p.id; });
    var eliminated = [];
    var kills = {};
    var winner = null;
    var rewardPaid = false;
    var matchState = 'active';
    var rewardCoins = 300;

    var match = {
      mode: 'skywars',
      name: 'Skywars Arena',
      center: { x: cx, y: cy, z: cz },
      voidY: voidY,
      ringRadius: ringRadius,
      islands: islands,
      chests: chests,
      blocksPlaced: blocksPlaced,
      rewardCoins: rewardCoins,
      players: roster,
      recordElimination: function (victimId, killerId) {
        var vid = String(victimId);
        var idx = aliveIds.indexOf(vid);
        if (idx === -1) return false;
        aliveIds.splice(idx, 1);

        var kid = killerId ? String(killerId) : null;
        if (kid && kid !== vid) {
          kills[kid] = (kills[kid] || 0) + 1;
        }
        var vInfo = roster.find(function (p) { return p.id === vid; });
        eliminated.push({
          victimId: vid,
          victimName: vInfo ? vInfo.name : vid,
          killerId: kid,
          at: Date.now()
        });

        if (aliveIds.length === 1 && matchState === 'active') {
          var winId = aliveIds[0];
          var winInfo = roster.find(function (p) { return p.id === winId; });
          winner = {
            id: winId,
            name: winInfo ? winInfo.name : winId,
            kills: kills[winId] || 0,
            rewardCoins: rewardCoins
          };
          matchState = 'finished';
          if (!rewardPaid) {
            rewardPaid = true;
            awardCoinsReward(winId, rewardCoins, cfg.onAwardCoins);
          }
        } else if (aliveIds.length === 0 && matchState === 'active') {
          matchState = 'finished';
        }
        return true;
      },
      checkVoidEliminations: function (playerPositions) {
        var out = [];
        if (matchState !== 'active' || !Array.isArray(playerPositions)) return out;
        for (var j = 0; j < playerPositions.length; j++) {
          var pos = playerPositions[j];
          if (!pos) continue;
          var pid = String(pos.id || pos.peerId || pos.name || '');
          if (aliveIds.indexOf(pid) === -1) continue;
          if (typeof pos.y === 'number' && pos.y <= voidY) {
            if (match.recordElimination(pid, pos.lastDamagerId || null)) out.push(pid);
          }
        }
        return out;
      },
      getStatus: function () {
        return {
          mode: 'skywars',
          state: matchState,
          islandCount: islands.length,
          chestCount: chests.length,
          voidY: voidY,
          alive: aliveIds.slice(),
          aliveCount: aliveIds.length,
          eliminated: eliminated.slice(),
          kills: Object.assign({}, kills),
          winner: winner,
          rewardCoins: rewardCoins
        };
      }
    };

    return match;
  }

  var activeMatch = null;

  var MiniGames = {
    MODES: MINIGAME_MODES,
    BUILD_THEMES: BUILD_BATTLE_THEMES,
    getModes: function () {
      return MINIGAME_MODES.map(function (m) { return Object.assign({}, m); });
    },
    getMode: function (id) {
      var needle = String(id || 'survival').toLowerCase();
      for (var i = 0; i < MINIGAME_MODES.length; i++) {
        if (MINIGAME_MODES[i].id === needle) return Object.assign({}, MINIGAME_MODES[i]);
      }
      return Object.assign({}, MINIGAME_MODES[0]);
    },
    buildSpleefArena: function (world, ox, oy, oz, opts) {
      var m = buildSpleefArena(world, ox, oy, oz, opts);
      activeMatch = m;
      return m;
    },
    startBuildBattle: function (world, ox, oy, oz, players, opts) {
      var m = startBuildBattle(world, ox, oy, oz, players, opts);
      activeMatch = m;
      return m;
    },
    buildSkywarsArena: function (world, ox, oy, oz, playerCount, opts) {
      var m = buildSkywarsArena(world, ox, oy, oz, playerCount, opts);
      activeMatch = m;
      return m;
    },
    getActiveMatch: function () {
      return activeMatch;
    },
    setActiveMatch: function (m) {
      activeMatch = m || null;
      return activeMatch;
    },
    clearActiveMatch: function () {
      activeMatch = null;
    },
    tick: function (dt, playerPositions) {
      if (!activeMatch) return null;
      if (activeMatch.mode === 'build_battle' && typeof activeMatch.tick === 'function') {
        activeMatch.tick(dt);
      } else if (activeMatch.mode === 'spleef' && Array.isArray(playerPositions)) {
        activeMatch.checkEliminations(playerPositions);
      } else if (activeMatch.mode === 'skywars' && Array.isArray(playerPositions)) {
        activeMatch.checkVoidEliminations(playerPositions);
      }
      return activeMatch.getStatus();
    }
  };

  // ---------------------------------------------------------------------------
  // Self-Contained Online Hub Modal (MC.Platform.mountHub)
  // ---------------------------------------------------------------------------

  var HUB_STYLE_ID = 'ov-hub-modal-styles-v4';

  function injectHubStyles(doc) {
    if (!doc || doc.getElementById(HUB_STYLE_ID)) return;
    var style = doc.createElement('style');
    style.id = HUB_STYLE_ID;
    style.textContent = [
      '.ov-hub-backdrop{position:fixed;inset:0;z-index:9500;background-color:#362519;background-image:var(--mc-tex-dirt);background-size:64px 64px;background-repeat:repeat;image-rendering:pixelated;display:none;align-items:stretch;justify-content:stretch;font-family:\'Minecraft\',monospace;color:#ffffff;padding:0;box-sizing:border-box}',
      '.ov-hub-backdrop *{box-sizing:border-box;border-radius:0!important}',
      '.ov-hub-backdrop.open{display:flex}',
      '.ov-hub-shell{width:100%;height:100%;display:flex;flex-direction:column;overflow:hidden;background:transparent}',
      '.ov-hub-header{display:flex;align-items:center;justify-content:space-between;padding:12px 20px;background:transparent}',
      '.ov-hub-title{display:flex;align-items:center;gap:12px;font-weight:normal;font-size:19px;color:#ffffff;text-shadow:2px 2px 0 #3f3f3f}',
      '.ov-hub-pill{font-size:12px;padding:2px 8px;background:#000000;color:#55ff55;border:2px solid #555555;text-shadow:2px 2px 0 #153f15}',
      '.ov-hub-pill.offline{color:#ffaa00;text-shadow:2px 2px 0 #3f2a00}',
      '.ov-hub-close{background-color:#6f6f6f;background-image:var(--mc-tex-btn);background-size:100% 100%;border:2px solid #000000;box-shadow:inset 2px 2px 0 rgba(255,255,255,0.34),inset -2px -3px 0 rgba(0,0,0,0.44);color:#e0e0e0;text-shadow:2px 2px 0 #3f3f3f;padding:6px 14px;cursor:pointer;font-family:\'Minecraft\',monospace;font-size:14px}',
      '.ov-hub-close:hover{background-image:var(--mc-tex-btn-hover);color:#ffffa0}',
      '.ov-hub-tabs{display:flex;gap:8px;padding:4px 20px 12px;justify-content:center;flex-wrap:wrap}',
      '.ov-hub-tab{background-color:#6f6f6f;background-image:var(--mc-tex-btn);background-size:100% 100%;border:2px solid #000000;box-shadow:inset 2px 2px 0 rgba(255,255,255,0.34),inset -2px -3px 0 rgba(0,0,0,0.44);color:#e0e0e0;text-shadow:2px 2px 0 #3f3f3f;padding:7px 14px;cursor:pointer;font-family:\'Minecraft\',monospace;font-size:14px}',
      '.ov-hub-tab:hover{background-image:var(--mc-tex-btn-hover);color:#ffffa0}',
      '.ov-hub-tab.active{background-image:var(--mc-tex-btn-hover);border-color:#ffffff;color:#ffffa0;text-shadow:2px 2px 0 #3f3f28}',
      '.ov-hub-body{padding:16px 24px 20px;overflow-y:auto;flex:1;display:flex;flex-direction:column;gap:14px;background-color:#1c130d;background-image:var(--mc-tex-dirt-trough);background-size:64px 64px;border-top:2px solid #000000;border-bottom:2px solid #000000;box-shadow:inset 0 10px 12px -4px rgba(0,0,0,0.9),inset 0 -10px 12px -4px rgba(0,0,0,0.9)}',
      '.ov-hub-grid{width:min(1040px,100%);margin:0 auto;display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:14px}',
      '.ov-hub-card{background:rgba(0,0,0,0.52);border:2px solid #555555;padding:12px;display:flex;flex-direction:column;gap:10px}',
      '.ov-hub-card h3{margin:0;font-size:15px;font-weight:normal;color:#ffffa0;text-shadow:2px 2px 0 #3f3f28}',
      '.ov-hub-muted{font-size:12px;color:#aaaaaa;text-shadow:2px 2px 0 #262626;line-height:1.4}',
      '.ov-hub-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}',
      '.ov-hub-input,.ov-hub-select{background:#000000;border:2px solid #a0a0a0;color:#ffffff;padding:7px 9px;font-family:\'Minecraft\',monospace;font-size:13px;outline:none;box-sizing:border-box}',
      '.ov-hub-input:focus,.ov-hub-select:focus{border-color:#ffffff}',
      '.ov-hub-btn{background-color:#6f6f6f;background-image:var(--mc-tex-btn);background-size:100% 100%;border:2px solid #000000;box-shadow:inset 2px 2px 0 rgba(255,255,255,0.34),inset -2px -3px 0 rgba(0,0,0,0.44);color:#e0e0e0;text-shadow:2px 2px 0 #3f3f3f;padding:7px 12px;font-family:\'Minecraft\',monospace;font-size:13px;cursor:pointer;white-space:nowrap}',
      '.ov-hub-btn:hover{background-image:var(--mc-tex-btn-hover);color:#ffffa0}',
      '.ov-hub-btn.green{color:#55ff55;text-shadow:2px 2px 0 #153f15}',
      '.ov-hub-btn.ghost{color:#e0e0e0}',
      '.ov-hub-btn.danger{color:#ff8080;text-shadow:2px 2px 0 #3f1515}',
      '.ov-hub-list{display:flex;flex-direction:column;gap:6px}',
      '.ov-hub-item{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 10px;background:rgba(0,0,0,0.45);border:2px solid #404040}',
      '.ov-hub-item:hover{background:#000000;border-color:#ffffff}',
      '.ov-hub-ping{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:#aaaaaa;text-shadow:2px 2px 0 #000000}',
      '.ov-hub-dot{width:8px;height:8px;display:inline-block;background:#808080;border:1px solid #000000}',
      '.ov-hub-dot.online{background:#55ff55}',
      '.ov-hub-mode-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:6px}',
      '.ov-hub-mode-btn{text-align:left;background:rgba(16,16,16,0.82);border:2px solid #555555;box-shadow:inset 2px 2px 0 rgba(255,255,255,0.12),inset -2px -2px 0 rgba(0,0,0,0.6);padding:8px;color:#ffffff;font-family:\'Minecraft\',monospace;cursor:pointer}',
      '.ov-hub-mode-btn:hover{border-color:#aaaaaa;background:rgba(32,36,56,0.9)}',
      '.ov-hub-mode-btn.selected{background:#2d3a6e;border-color:#ffffff;box-shadow:inset 2px 2px 0 rgba(255,255,255,0.28),inset -2px -2px 0 rgba(0,0,0,0.45);color:#ffffa0}',
      '.ov-hub-mode-btn .ov-hub-muted{color:#cccccc}',
      '.ov-hub-root input[type="checkbox"]{accent-color:#55ff55;width:14px;height:14px;cursor:pointer}',
      '.ov-hub-swatches{display:flex;gap:4px;margin:4px 0}',
      '.ov-hub-swatch{width:18px;height:18px;border:2px solid #000000}',
      '.ov-hub-table{width:100%;border-collapse:collapse;font-size:13px}',
      '.ov-hub-table th,.ov-hub-table td{padding:7px 9px;text-align:left;border-bottom:2px solid #333333;text-shadow:2px 2px 0 #000000}',
      '.ov-hub-table th{color:#ffffa0;font-weight:normal;font-size:12px}',
      '.ov-hub-table tr.me{background:rgba(85,85,255,0.22)}',
      '.ov-hub-badge{font-size:11px;padding:1px 6px;background:#000000;border:1px solid #555555;color:#55ffff}',
      '.ov-hub-notice{width:min(1040px,100%);margin:0 auto;font-size:13px;padding:8px 12px;background:#000000;border:2px solid #55ffff;color:#ffffff;text-shadow:2px 2px 0 #000000}',
      '.ov-hub-notice.err{border-color:#ff5555;color:#ffaaaa}',
      '.ov-hub-notice.ok{border-color:#55ff55;color:#aaffaa}'
    ].join('');
    (doc.head || doc.documentElement).appendChild(style);
  }

  function mountHub(containerEl, callbacks) {
    var cb = callbacks || {};
    var doc = (containerEl && containerEl.ownerDocument) || (typeof document !== 'undefined' ? document : null);
    if (!doc) {
      return {
        open: function () {},
        close: function () {},
        destroy: function () {},
        refresh: function () { return Promise.resolve(); },
        setTab: function () {},
        getElement: function () { return null; }
      };
    }

    injectHubStyles(doc);
    var host = containerEl || doc.body;
    var root = doc.createElement('div');
    root.className = 'ov-hub-backdrop';
    root.setAttribute('data-testid', 'ov-online-hub');

    var activeTab = 'play';
    var selectedMode = 'survival';
    var galleryFilter = { kind: 'all', sort: 'popular', q: '' };
    var lbMetric = 'blocksMined';
    var authSubTab = 'login';
    var statusBanner = null; // { type: 'ok'|'err'|'info', text }
    var pendingMessageTarget = null;
    var dmController = null;
    var unreadDmCount = (MC.Messaging && typeof MC.Messaging.getUnreadCount === 'function')
      ? MC.Messaging.getUnreadCount()
      : 0;
    var unsubUnread = (MC.Messaging && typeof MC.Messaging.onUnreadChange === 'function')
      ? MC.Messaging.onUnreadChange(function (cnt) {
        unreadDmCount = Number(cnt) || 0;
        var badgeEl = root.querySelector('[data-ov-dm-unread-badge]');
        if (badgeEl) {
          badgeEl.textContent = unreadDmCount > 0 ? String(unreadDmCount) : '';
          badgeEl.style.display = unreadDmCount > 0 ? 'inline-block' : 'none';
        }
      })
      : null;

    function destroyDmMount() {
      if (dmController && typeof dmController.destroy === 'function') {
        try { dmController.destroy(); } catch (_) {}
      }
      dmController = null;
    }

    function isSelfUsername(uname) {
      if (!uname) return false;
      var targetLow = String(uname).trim().toLowerCase();
      if (state.user && state.user.username && state.user.username.toLowerCase() === targetLow) return true;
      if (MC.Multiplayer && typeof MC.Multiplayer.getStatus === 'function') {
        var st = MC.Multiplayer.getStatus();
        if (st && st.playerName && st.playerName.toLowerCase() === targetLow) return true;
      }
      return false;
    }

    var cache = {
      rooms: [],
      friends: [],
      pendingRequests: [],
      gallery: [],
      leaderboard: [],
      currentUserRank: null,
      featured: null
    };

    function fetchFeaturedFeed() {
      return apiRequest('/api/featured', { method: 'GET' }).then(function (res) {
        if (!res.networkError && res.data && res.data.ok && res.data.featured) {
          return res.data;
        }
        return null;
      }).catch(function () {
        return null;
      });
    }

    function renderFeaturedSection() {
      var data = cache.featured;
      var f = data && data.featured ? data.featured : null;
      if (!f) return '';
      var items = [];
      if (Array.isArray(f.realms)) {
        f.realms.slice(0, 2).forEach(function (it) {
          if (it) items.push({ kind: 'realm', id: it.id || '', title: it.name || it.title || 'Featured Realm', meta: (it.ownerName ? 'By ' + it.ownerName : 'Shared Realm'), badge: 'REALM' });
        });
      }
      if (Array.isArray(f.replays)) {
        f.replays.slice(0, 2).forEach(function (it) {
          if (it) items.push({ kind: 'replay', id: it.id || '', title: it.title || 'Build Time-Lapse', meta: (it.authorName ? 'By ' + it.authorName : 'Replay'), badge: 'REPLAY' });
        });
      }
      if (Array.isArray(f.packs)) {
        f.packs.slice(0, 2).forEach(function (it) {
          if (it) items.push({ kind: 'pack', id: it.id || '', title: it.name || it.title || 'Resource Pack', meta: (it.authorName ? 'By ' + it.authorName : 'Pack'), badge: 'PACK' });
        });
      }
      if (Array.isArray(f.mapWorlds)) {
        f.mapWorlds.slice(0, 2).forEach(function (it) {
          if (it) items.push({ kind: 'worldmap', id: it.worldId || it.id || '', title: it.worldName || it.name || 'World Atlas', meta: (it.ownerName ? 'By ' + it.ownerName : 'World Map'), badge: 'MAP' });
        });
      }
      if (Array.isArray(f.gallery)) {
        f.gallery.slice(0, 2).forEach(function (it) {
          if (it) items.push({ kind: 'gallery', id: it.id || '', title: it.title || 'Community Creation', meta: (it.authorName ? 'By ' + it.authorName : 'Gallery'), badge: String(it.kind || 'SKIN').toUpperCase() });
        });
      }
      if (items.length === 0) return '';
      var seasonLabel = data && data.season ? (' · ' + escapeHtml(String(data.season))) : '';
      return '<div class="ov-hub-card" style="margin-top:10px">' +
        '<div class="ov-hub-row" style="justify-content:space-between">' +
          '<h3>Featured Community' + seasonLabel + '</h3>' +
          '<div class="ov-hub-row">' +
            '<button type="button" class="ov-hub-btn ghost" data-action="open-realms">Realms</button>' +
            '<button type="button" class="ov-hub-btn ghost" data-action="open-replays">Replays</button>' +
            '<button type="button" class="ov-hub-btn ghost" data-action="open-packs">Packs</button>' +
          '</div>' +
        '</div>' +
        '<div class="ov-hub-list">' +
        items.map(function (it) {
          return '<div class="ov-hub-item">' +
            '<div>' +
              '<span style="color:#ffffff;text-shadow:2px 2px 0 #000000">' + escapeHtml(it.title) + '</span> ' +
              '<span class="ov-hub-badge">' + escapeHtml(it.badge) + '</span>' +
              '<div class="ov-hub-muted">' + escapeHtml(it.meta) + '</div>' +
            '</div>' +
            '<button type="button" class="ov-hub-btn green" data-featured-kind="' + escapeHtml(it.kind) + '" data-featured-id="' + escapeHtml(it.id) + '">Open</button>' +
          '</div>';
        }).join('') +
        '</div>' +
      '</div>';
    }

    function notify(text, type) {
      statusBanner = text ? { text: text, type: type || 'info' } : null;
      if (typeof cb.onNotify === 'function' && text) {
        try { cb.onNotify(text, type || 'info'); } catch (_) {}
      }
      render();
    }

    function buildRoomInviteUrl(code) {
      var clean = String(code || '').trim().toUpperCase();
      if (!clean) return '';
      if (typeof location !== 'undefined' && location.origin && location.origin !== 'null') {
        return location.origin + '/?room=' + encodeURIComponent(clean);
      }
      return '?room=' + encodeURIComponent(clean);
    }

    function copyTextWithFallback(text) {
      if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        return navigator.clipboard.writeText(text).then(function () { return true; }).catch(function () { return false; });
      }
      if (typeof document !== 'undefined' && document.body) {
        try {
          var ta = document.createElement('textarea');
          ta.value = text;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.focus();
          ta.select();
          var ok = document.execCommand && document.execCommand('copy');
          document.body.removeChild(ta);
          return Promise.resolve(Boolean(ok));
        } catch (_) {}
      }
      return Promise.resolve(false);
    }

    function flashCopiedBtn(btnEl) {
      if (!btnEl) return;
      var orig = btnEl.dataset.origLabel || btnEl.textContent;
      btnEl.dataset.origLabel = orig;
      btnEl.textContent = 'Copied!';
      btnEl.style.borderColor = '#55ff55';
      btnEl.style.color = '#55ff55';
      if (btnEl._copyTimer) clearTimeout(btnEl._copyTimer);
      btnEl._copyTimer = setTimeout(function () {
        btnEl._copyTimer = null;
        btnEl.textContent = orig;
        btnEl.style.borderColor = '';
        btnEl.style.color = '';
      }, 1500);
    }

    function renderPlayTab() {
      var curMp = (MC.Multiplayer && typeof MC.Multiplayer.getStatus === 'function') ? MC.Multiplayer.getStatus() : null;
      var curCode = (curMp && curMp.connected && curMp.roomCode) ? String(curMp.roomCode).toUpperCase() : '';
      var hasActiveWorld = typeof cb.hasActiveWorld === 'function' ? Boolean(cb.hasActiveWorld()) : false;

      var currentRoomBannerHtml = curCode
        ? '<div class="ov-hub-card" data-testid="ov-current-room-banner" style="border-color:#55ffff;margin-bottom:10px;background:rgba(12,28,36,0.88)">' +
            '<div class="ov-hub-row" style="justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">' +
              '<div>' +
                '<div style="font-size:11px;color:#55ffff;letter-spacing:1px;text-transform:uppercase;margin-bottom:2px">Currently In Room</div>' +
                '<strong style="font-size:15px;color:#ffffff">' + escapeHtml((curMp && curMp.worldName) || 'Online Room') + '</strong> ' +
                '<span class="ov-hub-badge" style="color:#55ffff">' + escapeHtml(curCode) + '</span> ' +
                '<span class="ov-hub-badge">' + ((curMp && curMp.playerCount) || 1) + '/' + ((curMp && curMp.maxPlayers) || 8) + ' players</span>' +
              '</div>' +
              '<div class="ov-hub-row">' +
                '<button type="button" class="ov-hub-btn green" data-copy-room-link="' + escapeHtml(curCode) + '">Copy Invite Link</button>' +
                '<button type="button" class="ov-hub-btn ghost" data-copy-room-code="' + escapeHtml(curCode) + '">Copy Code</button>' +
              '</div>' +
            '</div>' +
          '</div>'
        : '';

      // Pinned "Your Active Room" banner when the user owns an open room they're not currently inside
      var ownedRooms = cache.rooms.filter(function (r) {
        return Boolean(r && r.isOwner && String(r.code || '').toUpperCase() !== curCode);
      });
      var ownedBannerHtml = ownedRooms.length > 0
        ? ownedRooms.map(function (r) {
          var maxP = r.maxPlayers || 8;
          var pCount = typeof r.playerCount === 'number' ? r.playerCount : 0;
          return '<div class="ov-hub-card" data-testid="ov-your-active-room" style="border-color:#55ff55;margin-bottom:10px;background:rgba(16,36,20,0.86)">' +
            '<div class="ov-hub-row" style="justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">' +
              '<div>' +
                '<div style="font-size:11px;color:#55ff55;letter-spacing:1px;text-transform:uppercase;margin-bottom:2px">Your Active Room</div>' +
                '<strong style="font-size:15px;color:#ffffff">' + escapeHtml(r.worldName || 'Your World') + '</strong> ' +
                '<span class="ov-hub-badge" style="color:#55ffff">' + escapeHtml(r.code) + '</span> ' +
                '<span class="ov-hub-badge">' + pCount + '/' + maxP + ' players</span>' +
              '</div>' +
              '<div class="ov-hub-row">' +
                '<button type="button" class="ov-hub-btn" data-copy-room-link="' + escapeHtml(r.code) + '">Copy Invite Link</button>' +
                '<button type="button" class="ov-hub-btn green" data-rejoin-room="' + escapeHtml(r.code) + '">Rejoin</button>' +
                '<button type="button" class="ov-hub-btn danger" data-close-owned-room="' + escapeHtml(r.code) + '">Close Room</button>' +
              '</div>' +
            '</div>' +
          '</div>';
        }).join('')
        : '';

      var modesHtml = MINIGAME_MODES.map(function (m) {
        var cls = 'ov-hub-mode-btn' + (selectedMode === m.id ? ' selected' : '');
        return '<button type="button" class="' + cls + '" data-mode="' + m.id + '">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px">' +
          '<strong style="font-size:13px">' + escapeHtml(m.name) + '</strong>' +
          '<span class="ov-hub-badge">' + escapeHtml(m.badge) + '</span>' +
          '</div>' +
          '<div class="ov-hub-muted" style="font-size:11px">' + escapeHtml(m.description) + '</div>' +
          '</button>';
      }).join('');

      var pingSvg = '<svg width="20" height="16" viewBox="0 0 10 8" shape-rendering="crispEdges">' +
        '<rect x="0" y="6" width="1.6" height="2" fill="#55ff55"/>' +
        '<rect x="2" y="5" width="1.6" height="3" fill="#55ff55"/>' +
        '<rect x="4" y="3" width="1.6" height="5" fill="#55ff55"/>' +
        '<rect x="6" y="2" width="1.6" height="6" fill="#55ff55"/>' +
        '<rect x="8" y="0" width="1.6" height="8" fill="#55ff55"/>' +
      '</svg>';

      var browseRooms = cache.rooms.filter(function (r) {
        return !(r && r.isOwner && String(r.code || '').toUpperCase() !== curCode);
      });

      var roomsHtml = browseRooms.length === 0
        ? '<div class="ov-hub-muted">No active worlds listed right now. Host one on the right or join by code!</div>'
        : browseRooms.map(function (r) {
          var maxP = r.maxPlayers || 8;
          var pCount = typeof r.playerCount === 'number' ? r.playerCount : 0;
          var hostName = r.hostName || 'Host';
          var msgHostBtn = (!isSelfUsername(hostName) && hostName !== 'Host')
            ? '<button type="button" class="ov-hub-btn ghost" data-message-player="' + escapeHtml(hostName) + '">Message</button>'
            : '';
          var visBadge = r.isOwner
            ? ' <span class="ov-hub-badge" style="border-color:#ffff55;color:#ffff55">YOUR ROOM</span>'
            : ((r.visibility === 'friends' || r.isFriendRoom)
              ? ' <span class="ov-hub-badge" style="border-color:#55ff55;color:#55ff55">FRIENDS</span>'
              : (r.visibility === 'private' ? ' <span class="ov-hub-badge">PRIVATE</span>' : ''));
          var modeLabel = r.gameMode || r.worldMode || 'survival';
          var worldTypeLabel = (r.worldMode && r.worldMode !== 'default' && r.worldMode !== modeLabel)
            ? (' <span class="ov-hub-badge">' + escapeHtml(r.worldMode) + '</span>')
            : '';
          var joinBtnLabel = String(r.code || '').toUpperCase() === curCode ? 'In Room' : (r.isOwner ? 'Rejoin' : 'Join');
          return '<div class="ov-hub-item">' +
            '<div>' +
            '<span style="color:#ffffff;text-shadow:2px 2px 0 #000000">' + escapeHtml(r.worldName || 'OpenVoxel World') + '</span> ' +
            '<span class="ov-hub-badge">' + escapeHtml(modeLabel) + '</span>' + worldTypeLabel + ' ' +
            '<span class="ov-hub-badge">' + escapeHtml(r.code) + '</span>' + visBadge +
            '<div class="ov-hub-muted">Host: ' + escapeHtml(hostName) + '</div>' +
            '</div>' +
            '<div class="ov-hub-row">' +
            '<span class="ov-hub-ping">' + pCount + '/' + maxP + ' ' + pingSvg + '</span>' +
            '<button type="button" class="ov-hub-btn ghost" data-copy-room-link="' + escapeHtml(r.code) + '">Copy Link</button>' +
            msgHostBtn +
            '<button type="button" class="ov-hub-btn green" data-join-room="' + escapeHtml(r.code) + '">' + joinBtnLabel + '</button>' +
            '</div>' +
            '</div>';
        }).join('');

      var inRoomPeers = (MC.Messaging && typeof MC.Messaging.getInRoomPeers === 'function')
        ? MC.Messaging.getInRoomPeers()
        : ((MC.Multiplayer && typeof MC.Multiplayer.isConnected === 'function' && MC.Multiplayer.isConnected() && typeof MC.Multiplayer.getPeerList === 'function')
          ? (MC.Multiplayer.getPeerList() || [])
          : []);
      var inRoomSection = inRoomPeers.length > 0
        ? '<h3 style="margin-top:8px">Players in Your Room (' + inRoomPeers.length + ')</h3>' +
          '<div class="ov-hub-list">' +
          inRoomPeers.map(function (p) {
            return '<div class="ov-hub-item">' +
              '<div class="ov-hub-row" style="gap:6px">' +
                '<span class="ov-hub-dot online"></span>' +
                '<strong>' + escapeHtml(p.name || 'Player') + '</strong>' +
                '<span class="ov-hub-badge">ONLINE</span>' +
              '</div>' +
              '<button type="button" class="ov-hub-btn green" data-message-player="' + escapeHtml(p.name || '') + '">Message</button>' +
            '</div>';
          }).join('') +
          '</div>'
        : '';

      var hostCurrentBtn = hasActiveWorld
        ? '<button type="button" class="ov-hub-btn green" data-action="host-current-world">Host Current World</button>'
        : '';

      return currentRoomBannerHtml + ownedBannerHtml +
      '<div class="ov-hub-grid">' +
        '<div class="ov-hub-card">' +
          '<div class="ov-hub-row" style="justify-content:space-between">' +
            '<h3>Active Worlds</h3>' +
            '<div class="ov-hub-row">' +
              '<button type="button" class="ov-hub-btn green" data-action="quick-match">Quick Match</button>' +
              '<button type="button" class="ov-hub-btn" data-action="open-realms">Realms</button>' +
              '<button type="button" class="ov-hub-btn ghost" data-action="invite-friends">Invite Friends</button>' +
              '<button type="button" class="ov-hub-btn ghost" data-action="refresh-rooms">Refresh</button>' +
            '</div>' +
          '</div>' +
          '<div class="ov-hub-list">' + roomsHtml + '</div>' +
          inRoomSection +
        '</div>' +
        '<div class="ov-hub-card">' +
          '<h3>Join by Code</h3>' +
          '<div class="ov-hub-row">' +
            '<input class="ov-hub-input" id="ov-hub-join-code" maxlength="8" placeholder="e.g. K7M2" style="width:140px;text-transform:uppercase;letter-spacing:2px;font-weight:700" />' +
            '<button type="button" class="ov-hub-btn green" data-action="join-code">Join Room</button>' +
          '</div>' +
          '<h3 style="margin-top:8px">Host a World</h3>' +
          '<div class="ov-hub-row">' +
            '<input class="ov-hub-input" id="ov-hub-room-name" placeholder="World name (e.g. Survival Camp)" style="flex:1;min-width:150px" />' +
            '<select class="ov-hub-input" id="ov-hub-room-world-type" aria-label="World Type" style="width:auto;min-width:120px">' +
              '<option value="default" selected>Default</option>' +
              '<option value="superflat">Superflat</option>' +
              '<option value="amplified">Amplified</option>' +
              '<option value="skyblock">Skyblock</option>' +
            '</select>' +
            '<select class="ov-hub-input" id="ov-hub-room-visibility" aria-label="Room Privacy" style="width:auto;min-width:130px">' +
              '<option value="public" selected>Public</option>' +
              '<option value="friends">Friends Only</option>' +
              '<option value="private">Private (Code)</option>' +
            '</select>' +
          '</div>' +
          '<div class="ov-hub-mode-grid">' + modesHtml + '</div>' +
          '<div class="ov-hub-row">' +
            hostCurrentBtn +
            '<button type="button" class="ov-hub-btn ' + (hasActiveWorld ? '' : 'green') + '" data-action="host-room">' + (hasActiveWorld ? 'Host New World' : 'Create & Host Room') + '</button>' +
            '<button type="button" class="ov-hub-btn ghost" data-action="start-local-minigame">Local Arena</button>' +
          '</div>' +
        '</div>' +
      '</div>' +
      renderFeaturedSection();
    }

    function renderAccountTab() {
      var u = state.user;
      var accountCard;
      if (!u) {
        var isReg = authSubTab === 'register' || authSubTab === 'upgrade';
        accountCard = '<div class="ov-hub-card">' +
          '<div class="ov-hub-row">' +
            '<button type="button" class="ov-hub-btn ' + (authSubTab === 'login' ? '' : 'ghost') + '" data-auth-mode="login">Sign In</button>' +
            '<button type="button" class="ov-hub-btn ' + (authSubTab === 'register' ? '' : 'ghost') + '" data-auth-mode="register">Create Account</button>' +
            '<button type="button" class="ov-hub-btn ' + (authSubTab === 'upgrade' ? '' : 'ghost') + '" data-auth-mode="upgrade">Upgrade Guest</button>' +
          '</div>' +
          '<div class="ov-hub-muted">' + (
            authSubTab === 'upgrade'
              ? 'Upgrade your local guest session to a real OpenVoxel account — your VoxelCoins, skin, cosmetics, and stats transfer automatically!'
              : (isReg ? 'Create a persistent account to sync cosmetics, unlock your Friend Code, and climb global leaderboards.' : 'Sign in with your OpenVoxel username and password.')
          ) + '</div>' +
          '<input class="ov-hub-input" id="ov-hub-auth-user" placeholder="Username (3-20 letters, numbers, _)" />' +
          '<input class="ov-hub-input" id="ov-hub-auth-pass" type="password" placeholder="Password (min 6 characters)" />' +
          '<button type="button" class="ov-hub-btn green" data-action="submit-auth">' +
            (authSubTab === 'login' ? 'Sign In' : (authSubTab === 'upgrade' ? 'Upgrade & Migrate Progress' : 'Create Account')) +
          '</button>' +
        '</div>';
      } else {
        accountCard = '<div class="ov-hub-card">' +
          '<div class="ov-hub-row" style="justify-content:space-between">' +
            '<div>' +
              '<h3 style="font-size:17px">' + escapeHtml(u.username) + ' <span class="ov-hub-badge">Lv ' + (u.level || 1) + '</span></h3>' +
              '<div class="ov-hub-muted">' + formatNumber(u.coins || 0) + ' VC · ' + formatNumber(u.xp || 0) + ' XP</div>' +
            '</div>' +
            '<button type="button" class="ov-hub-btn danger" data-action="logout">Sign Out</button>' +
          '</div>' +
          '<div class="ov-hub-item">' +
            '<div><div class="ov-hub-muted">Your Friend Code</div><strong style="font-size:16px;letter-spacing:1.5px">' + escapeHtml(u.friendCode || 'OV-0000') + '</strong></div>' +
            '<button type="button" class="ov-hub-btn ghost" data-action="copy-friend-code">Copy Code</button>' +
          '</div>' +
          '<div class="ov-hub-row">' +
            '<input class="ov-hub-input" id="ov-hub-bio" value="' + escapeHtml(u.bio || '') + '" placeholder="Set your player bio..." style="flex:1" />' +
            '<button type="button" class="ov-hub-btn" data-action="save-bio">Save Bio</button>' +
          '</div>' +
        '</div>';
      }

      var friendsHtml = !u
        ? '<div class="ov-hub-muted">Sign in to add friends by Friend Code and join their rooms in one click.</div>'
        : (cache.friends.length === 0
          ? '<div class="ov-hub-muted">No friends added yet. Share your Friend Code or add a friend above!</div>'
          : cache.friends.map(function (f) {
            var joinBtn = f.currentRoom
              ? '<button type="button" class="ov-hub-btn green" data-join-room="' + escapeHtml(f.currentRoom) + '">Join ' + escapeHtml(f.currentRoom) + '</button>'
              : '';
            return '<div class="ov-hub-item">' +
              '<div>' +
                '<div class="ov-hub-row" style="gap:6px">' +
                  '<span class="ov-hub-dot ' + (f.online ? 'online' : '') + '"></span>' +
                  '<strong>' + escapeHtml(f.username) + '</strong>' +
                  '<span class="ov-hub-badge">' + escapeHtml(f.friendCode || '') + '</span>' +
                  '<span class="ov-hub-muted">Lv ' + (f.level || 1) + '</span>' +
                '</div>' +
                '<div class="ov-hub-muted">' + (f.online ? (f.currentRoom ? 'Playing in Room ' + escapeHtml(f.currentRoom) : 'Online') : 'Offline') + '</div>' +
              '</div>' +
              '<div class="ov-hub-row">' + joinBtn +
                '<button type="button" class="ov-hub-btn" data-message-player="' + escapeHtml(f.username) + '">Message</button>' +
                '<button type="button" class="ov-hub-btn ghost" data-remove-friend="' + escapeHtml(f.id) + '">Remove</button>' +
              '</div>' +
            '</div>';
          }).join(''));

      var pendingHtml = (u && Array.isArray(cache.pendingRequests) && cache.pendingRequests.length > 0)
        ? ('<div class="ov-hub-list" style="margin-bottom:6px">' +
            '<div class="ov-hub-muted" style="color:#ffffa0">Pending Friend Requests (' + cache.pendingRequests.length + ')</div>' +
            cache.pendingRequests.map(function (req) {
              return '<div class="ov-hub-item">' +
                '<div><strong>' + escapeHtml(req.username || 'Player') + '</strong> <span class="ov-hub-badge">' + escapeHtml(req.friendCode || '') + '</span></div>' +
                '<div class="ov-hub-row">' +
                  '<button type="button" class="ov-hub-btn green" data-accept-friend="' + escapeHtml(req.id || req.username || '') + '">Accept</button>' +
                  '<button type="button" class="ov-hub-btn ghost" data-decline-friend="' + escapeHtml(req.id || req.username || '') + '">Decline</button>' +
                '</div>' +
              '</div>';
            }).join('') +
          '</div>')
        : '';

      var friendsCard = '<div class="ov-hub-card">' +
        '<div class="ov-hub-row" style="justify-content:space-between">' +
          '<h3>Friends (' + cache.friends.length + ')</h3>' +
          (u ? '<button type="button" class="ov-hub-btn green" data-action="invite-friends">Invite Friends</button>' : '') +
        '</div>' +
        (u ? ('<div class="ov-hub-row">' +
          '<input class="ov-hub-input" id="ov-hub-add-friend" placeholder="Friend Code (OV-XXXX) or Username" style="flex:1" />' +
          '<button type="button" class="ov-hub-btn" data-action="add-friend">Add Friend</button>' +
        '</div>' + pendingHtml + '<div id="ov-hub-presence-friends"></div>') : '') +
        '<div class="ov-hub-list">' + friendsHtml + '</div>' +
      '</div>';

      return '<div class="ov-hub-grid">' + accountCard + friendsCard + '</div>';
    }

    function renderGalleryTab() {
      var cards = cache.gallery.length === 0
        ? '<div class="ov-hub-muted">No matching community creations found.</div>'
        : cache.gallery.map(function (item) {
          var swatches = '';
          if (item.kind === 'skin' && item.payload && Array.isArray(item.payload.previewColors)) {
            var safeColors = item.payload.previewColors.slice(0, 8).filter(function (c) {
              return typeof c === 'string' && /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(c.trim());
            });
            swatches = '<div class="ov-hub-swatches">' + safeColors.map(function (c) {
              return '<span class="ov-hub-swatch" style="background:' + escapeHtml(c.trim()) + '"></span>';
            }).join('') + '</div>';
          } else if (item.kind === 'blueprint' && item.payload && Array.isArray(item.payload.size)) {
            var safeDims = item.payload.size.slice(0, 3).map(function (n) {
              var v = Number(n);
              return Number.isFinite(v) ? Math.max(0, Math.min(256, Math.floor(v))) : 0;
            });
            var blkCount = (item.payload.blocks && Array.isArray(item.payload.blocks)) ? item.payload.blocks.length : 0;
            swatches = '<div class="ov-hub-muted">Size: ' + escapeHtml(safeDims.join('x')) + ' · ' + blkCount + ' blocks</div>';
          }
          return '<div class="ov-hub-card">' +
            '<div class="ov-hub-row" style="justify-content:space-between">' +
              '<h3>' + escapeHtml(item.title) + '</h3>' +
              '<span class="ov-hub-badge">' + escapeHtml(item.kind.toUpperCase()) + '</span>' +
            '</div>' +
            swatches +
            '<div class="ov-hub-muted">' + escapeHtml(item.description || 'Community creation') + '</div>' +
            '<div class="ov-hub-muted">By ' + escapeHtml(item.authorName || 'Anonymous') + ' · ' + (item.likes || 0) + ' likes · ' + (item.downloads || 0) + ' imports</div>' +
            '<div class="ov-hub-row">' +
              '<button type="button" class="ov-hub-btn ghost" data-like-item="' + escapeHtml(item.id) + '">Like (' + (item.likes || 0) + ')</button>' +
              '<button type="button" class="ov-hub-btn green" data-import-item="' + escapeHtml(item.id) + '">1-Click Import</button>' +
              ((item.authorName && !isSelfUsername(item.authorName))
                ? '<button type="button" class="ov-hub-btn ghost" data-message-player="' + escapeHtml(item.authorName) + '">Message</button>'
                : '') +
            '</div>' +
          '</div>';
        }).join('');

      return '<div class="ov-hub-row" style="justify-content:space-between">' +
        '<div class="ov-hub-row">' +
          '<button type="button" class="ov-hub-btn ' + (galleryFilter.kind === 'all' ? '' : 'ghost') + '" data-gal-kind="all">All</button>' +
          '<button type="button" class="ov-hub-btn ' + (galleryFilter.kind === 'skin' ? '' : 'ghost') + '" data-gal-kind="skin">Skins</button>' +
          '<button type="button" class="ov-hub-btn ' + (galleryFilter.kind === 'blueprint' ? '' : 'ghost') + '" data-gal-kind="blueprint">Blueprints</button>' +
        '</div>' +
        '<div class="ov-hub-row">' +
          '<input class="ov-hub-input" id="ov-hub-gal-search" value="' + escapeHtml(galleryFilter.q) + '" placeholder="Search tags, title..." />' +
          '<select class="ov-hub-select" id="ov-hub-gal-sort">' +
            '<option value="popular"' + (galleryFilter.sort === 'popular' ? ' selected' : '') + '>Most Popular</option>' +
            '<option value="newest"' + (galleryFilter.sort === 'newest' ? ' selected' : '') + '>Newest</option>' +
          '</select>' +
          '<button type="button" class="ov-hub-btn" data-action="search-gallery">Go</button>' +
        '</div>' +
      '</div>' +
      '<div class="ov-hub-grid">' + cards + '</div>';
    }

    function renderLeaderboardTab() {
      var metricBtns = LEADERBOARD_METRICS.map(function (m) {
        return '<button type="button" class="ov-hub-btn ' + (lbMetric === m.id ? '' : 'ghost') + '" data-lb-metric="' + m.id + '">' + escapeHtml(m.label) + '</button>';
      }).join('');

      var myRankBar = cache.currentUserRank
        ? '<div class="ov-hub-notice ok">Your Rank: <strong>#' + cache.currentUserRank.rank + '</strong> (' + escapeHtml(cache.currentUserRank.username) + ') — Score: <strong>' + formatNumber(cache.currentUserRank.score) + '</strong></div>'
        : '';

      var rows = cache.leaderboard.length === 0
        ? '<tr><td colspan="5" class="ov-hub-muted">No leaderboard scores recorded yet. Play and sync your profile to claim #1!</td></tr>'
        : cache.leaderboard.map(function (e) {
          var isMe = isSelfUsername(e.username);
          var medal = e.rank === 1 ? '#1 GOLD' : (e.rank === 2 ? '#2 SILVER' : (e.rank === 3 ? '#3 BRONZE' : '#' + e.rank));
          var dmCell = isMe
            ? '<span class="ov-hub-muted">You</span>'
            : '<button type="button" class="ov-hub-btn ghost" data-message-player="' + escapeHtml(e.username) + '">Message</button>';
          return '<tr class="' + (isMe ? 'me' : '') + '">' +
            '<td><strong>' + medal + '</strong></td>' +
            '<td>' + escapeHtml(e.username) + '</td>' +
            '<td><span class="ov-hub-badge">Lv ' + (e.level || 1) + ' ' + escapeHtml(e.badge || 'Novice') + '</span></td>' +
            '<td><strong>' + formatNumber(e.score) + '</strong></td>' +
            '<td>' + dmCell + '</td>' +
          '</tr>';
        }).join('');

      return '<div class="ov-hub-row">' + metricBtns + '</div>' +
        myRankBar +
        '<div class="ov-hub-card" style="padding:0;overflow:hidden">' +
          '<table class="ov-hub-table">' +
            '<thead><tr><th>Rank</th><th>Player</th><th>Tier</th><th>Score</th><th>Chat</th></tr></thead>' +
            '<tbody>' + rows + '</tbody>' +
          '</table>' +
        '</div>';
    }

    function render() {
      // Preserve live form values & focus so background room/profile refreshes never wipe user input!
      var preservedIds = [
        'ov-hub-join-code',
        'ov-hub-room-name',
        'ov-hub-room-world-type',
        'ov-hub-room-visibility',
        'ov-hub-add-friend',
        'ov-hub-auth-user',
        'ov-hub-auth-pass',
        'ov-hub-bio',
        'ov-hub-gal-search',
        'ov-hub-gal-sort'
      ];
      var preservedValues = Object.create(null);
      for (var pi = 0; pi < preservedIds.length; pi++) {
        var pid = preservedIds[pi];
        var pel = root.querySelector('#' + pid);
        if (pel) preservedValues[pid] = pel.value;
      }
      var activeEl = typeof document !== 'undefined' ? document.activeElement : null;
      var activeId = (activeEl && root.contains(activeEl) && activeEl.id) ? activeEl.id : '';
      var selStart = (activeEl && typeof activeEl.selectionStart === 'number') ? activeEl.selectionStart : null;
      var selEnd = (activeEl && typeof activeEl.selectionEnd === 'number') ? activeEl.selectionEnd : null;

      destroyDmMount();
      var isOfflineUser = Boolean(state.user && (state.user.offline === true || String(state.user.id || '').indexOf('local_') === 0));
      var connPill = isOfflineUser
        ? '<span class="ov-hub-pill offline" style="background:#5a3b00;border-color:#ffaa00;color:#ffdd66">LOCAL ONLY (Not on server)</span>'
        : (state.online
          ? '<span class="ov-hub-pill">ONLINE</span>'
          : '<span class="ov-hub-pill offline">OFFLINE MODE</span>');

      var offlineBannerHtml = isOfflineUser
        ? '<div class="ov-hub-notice err" style="background:#4a3000;border-color:#ffaa00;color:#ffe08a">This account is local-only and NOT saved on the online server. Please sign out and register again online.</div>'
        : '';

      var bannerHtml = offlineBannerHtml + (statusBanner
        ? '<div class="ov-hub-notice ' + escapeHtml(statusBanner.type || '') + '">' + escapeHtml(statusBanner.text) + '</div>'
        : '');

      var bodyHtml = '';
      if (activeTab === 'play') bodyHtml = renderPlayTab();
      else if (activeTab === 'account') bodyHtml = renderAccountTab();
      else if (activeTab === 'messages') bodyHtml = '<div id="ov-hub-messages-mount"></div>';
      else if (activeTab === 'gallery') bodyHtml = renderGalleryTab();
      else bodyHtml = renderLeaderboardTab();

      var unreadBadgeHtml = '<span data-ov-dm-unread-badge style="margin-left:6px;padding:1px 5px;background:#5a1111;border:1px solid #ff5555;color:#ffffff;font-size:11px;display:' + (unreadDmCount > 0 ? 'inline-block' : 'none') + '">' + (unreadDmCount > 0 ? unreadDmCount : '') + '</span>';

      root.innerHTML =
        '<div class="ov-hub-shell" role="dialog" aria-label="OpenVoxel Online Hub">' +
          '<div class="ov-hub-header">' +
            '<div class="ov-hub-title">OpenVoxel Online Hub ' + connPill + (state.user ? (' <span class="ov-hub-badge">' + escapeHtml(state.user.username) + '</span>') : '') + '</div>' +
            '<button type="button" class="ov-hub-close" data-action="close">Close</button>' +
          '</div>' +
          '<div class="ov-hub-tabs">' +
            '<button type="button" class="ov-hub-tab ' + (activeTab === 'play' ? 'active' : '') + '" data-tab="play">Play Online</button>' +
            '<button type="button" class="ov-hub-tab ' + (activeTab === 'account' ? 'active' : '') + '" data-tab="account">Account &amp; Friends</button>' +
            '<button type="button" class="ov-hub-tab ' + (activeTab === 'messages' ? 'active' : '') + '" data-tab="messages">Messages' + unreadBadgeHtml + '</button>' +
            '<button type="button" class="ov-hub-tab ' + (activeTab === 'gallery' ? 'active' : '') + '" data-tab="gallery">Community Gallery</button>' +
            '<button type="button" class="ov-hub-tab ' + (activeTab === 'leaderboard' ? 'active' : '') + '" data-tab="leaderboard">Leaderboards</button>' +
          '</div>' +
          '<div class="ov-hub-body">' + bannerHtml + bodyHtml + '</div>' +
        '</div>';

      if (activeTab === 'messages') {
        var dmMountEl = root.querySelector('#ov-hub-messages-mount');
        if (dmMountEl && MC.Messaging && typeof MC.Messaging.mount === 'function') {
          var initTarget = pendingMessageTarget;
          pendingMessageTarget = null;
          dmController = MC.Messaging.mount(dmMountEl, {
            initialTarget: initTarget,
            onUnreadChange: function (cnt) {
              unreadDmCount = Number(cnt) || 0;
              var badgeEl = root.querySelector('[data-ov-dm-unread-badge]');
              if (badgeEl) {
                badgeEl.textContent = unreadDmCount > 0 ? String(unreadDmCount) : '';
                badgeEl.style.display = unreadDmCount > 0 ? 'inline-block' : 'none';
              }
            }
          });
        } else if (dmMountEl) {
          dmMountEl.innerHTML = '<div class="ov-hub-muted">Messaging module is unavailable.</div>';
        }
      }
      if (activeTab === 'account') {
        var presEl = root.querySelector('#ov-hub-presence-friends');
        if (presEl && MC.Presence && typeof MC.Presence.renderFriendBadges === 'function') {
          try { MC.Presence.renderFriendBadges(presEl); } catch (_) {}
        }
      }

      // Restore preserved form values & focus after re-render
      for (var ri = 0; ri < preservedIds.length; ri++) {
        var rid = preservedIds[ri];
        if (preservedValues[rid] !== undefined) {
          var rel = root.querySelector('#' + rid);
          if (rel && rel.value !== preservedValues[rid]) {
            rel.value = preservedValues[rid];
          }
        }
      }
      if (activeId) {
        var focusEl = root.querySelector('#' + activeId);
        if (focusEl && typeof focusEl.focus === 'function') {
          try {
            focusEl.focus();
            if (selStart !== null && typeof focusEl.setSelectionRange === 'function') {
              focusEl.setSelectionRange(selStart, selEnd !== null ? selEnd : selStart);
            }
          } catch (_) {}
        }
      }
    }

    function refreshActiveTab() {
      if (activeTab === 'messages') {
        if (dmController && typeof dmController.refresh === 'function') {
          return dmController.refresh();
        }
        render();
        return Promise.resolve();
      }
      if (activeTab === 'play') {
        return Promise.all([
          listPublicRooms(),
          fetchFeaturedFeed()
        ]).then(function (arr) {
          cache.rooms = (arr[0] && arr[0].rooms) || [];
          if (arr[1]) cache.featured = arr[1];
          render();
        });
      }
      if (activeTab === 'account') {
        if (!state.user) {
          cache.friends = [];
          cache.pendingRequests = [];
          render();
          return Promise.resolve();
        }
        return getProfile().then(function (r) {
          cache.friends = (r && r.friends) || [];
          cache.pendingRequests = (r && r.pendingRequests) || [];
          render();
        });
      }
      if (activeTab === 'gallery') {
        return listGallery(galleryFilter).then(function (r) {
          cache.gallery = r.items || [];
          render();
        });
      }
      return getLeaderboard(lbMetric).then(function (r) {
        cache.leaderboard = r.entries || [];
        cache.currentUserRank = r.currentUserRank || null;
        render();
      });
    }

    root.addEventListener('click', function (ev) {
      var target = ev.target && ev.target.closest ? ev.target.closest('button') : null;
      if (!target) {
        if (ev.target === root) controller.close();
        return;
      }

      if (target.dataset.tab) {
        activeTab = target.dataset.tab;
        statusBanner = null;
        render();
        refreshActiveTab();
        return;
      }

      if (target.dataset.mode) {
        selectedMode = target.dataset.mode;
        render();
        return;
      }

      if (target.dataset.authMode) {
        authSubTab = target.dataset.authMode;
        statusBanner = null;
        render();
        return;
      }

      if (target.dataset.galKind) {
        galleryFilter.kind = target.dataset.galKind;
        refreshActiveTab();
        return;
      }

      if (target.dataset.lbMetric) {
        lbMetric = target.dataset.lbMetric;
        refreshActiveTab();
        return;
      }

      if (target.dataset.messagePlayer) {
        pendingMessageTarget = target.dataset.messagePlayer;
        activeTab = 'messages';
        statusBanner = null;
        render();
        return;
      }

      if (target.dataset.joinRoom) {
        var roomCode = target.dataset.joinRoom;
        controller.close(true);
        if (typeof cb.onJoinRoom === 'function') cb.onJoinRoom(roomCode);
        return;
      }

      if (target.dataset.removeFriend) {
        removeFriend(target.dataset.removeFriend).then(function (r) {
          cache.friends = r.friends || [];
          triggerLivePresenceRefresh();
          notify(r.ok ? 'Friend removed.' : r.error, r.ok ? 'ok' : 'err');
        });
        return;
      }

      if (target.dataset.acceptFriend) {
        acceptFriendRequest(target.dataset.acceptFriend).then(function (r) {
          if (r.ok) {
            cache.friends = r.friends || [];
            cache.pendingRequests = r.pendingRequests || [];
            notify('Friend request accepted!', 'ok');
          } else {
            notify(r.error || 'Could not accept friend request', 'err');
          }
        });
        return;
      }

      if (target.dataset.declineFriend) {
        declineFriendRequest(target.dataset.declineFriend).then(function (r) {
          if (r.ok) {
            cache.friends = r.friends || [];
            cache.pendingRequests = r.pendingRequests || [];
            notify('Friend request declined.', 'info');
          } else {
            notify(r.error || 'Could not decline friend request', 'err');
          }
        });
        return;
      }

      if (target.dataset.likeItem) {
        likeGalleryItem(target.dataset.likeItem).then(function (r) {
          if (r.ok) {
            cache.gallery = cache.gallery.map(function (it) { return it.id === r.id ? Object.assign({}, it, { likes: r.likes }) : it; });
            render();
          }
        });
        return;
      }

      if (target.dataset.importItem) {
        var found = cache.gallery.find(function (it) { return it.id === target.dataset.importItem; });
        if (!found) return;
        downloadGalleryItem(found.id).then(function () {
          if (found.kind === 'skin' && typeof cb.onImportSkin === 'function') {
            cb.onImportSkin(found);
          } else if (found.kind === 'blueprint' && typeof cb.onImportBlueprint === 'function') {
            cb.onImportBlueprint(found);
          }
          notify('Imported "' + found.title + '"!', 'ok');
        });
        return;
      }

      if (target.dataset.copyRoomLink) {
        var linkCode = String(target.dataset.copyRoomLink || '').trim().toUpperCase();
        var inviteUrl = buildRoomInviteUrl(linkCode);
        flashCopiedBtn(target);
        copyTextWithFallback(inviteUrl).then(function () {
          if (typeof cb.onNotify === 'function') {
            try { cb.onNotify('Copied invite link for ' + linkCode + '!', 'ok'); } catch (_) {}
          }
        });
        return;
      }

      if (target.dataset.copyRoomCode) {
        var copyCode = String(target.dataset.copyRoomCode || '').trim().toUpperCase();
        flashCopiedBtn(target);
        copyTextWithFallback(copyCode).then(function () {
          if (typeof cb.onNotify === 'function') {
            try { cb.onNotify('Copied room code: ' + copyCode, 'ok'); } catch (_) {}
          }
        });
        return;
      }

      if (target.dataset.rejoinRoom) {
        var rCode = target.dataset.rejoinRoom;
        var rMatch = cache.rooms.find(function (r) { return r.code === rCode; });
        controller.close(true);
        if (typeof cb.onJoinRoom === 'function') cb.onJoinRoom(rCode, rMatch);
        return;
      }

      if (target.dataset.closeOwnedRoom) {
        var cCode = target.dataset.closeOwnedRoom;
        var closeProm = typeof cb.onCloseRoom === 'function'
          ? Promise.resolve(cb.onCloseRoom(cCode))
          : (MC.Multiplayer && typeof MC.Multiplayer.closeRoom === 'function'
            ? MC.Multiplayer.closeRoom(cCode)
            : Promise.resolve({ ok: false }));
        closeProm.then(function (r) {
          if (r && r.ok) {
            cache.rooms = cache.rooms.filter(function (x) { return x.code !== cCode; });
            notify('Closed room ' + cCode + '.', 'ok');
          } else {
            notify((r && r.error) || 'Could not close room.', 'err');
          }
        });
        return;
      }

      if (target.dataset.featuredKind) {
        var fKind = target.dataset.featuredKind;
        var fId = target.dataset.featuredId || '';
        if (fKind === 'realm') {
          controller.close(true);
          if (typeof cb.onOpenRealms === 'function') cb.onOpenRealms(fId);
          else if (MC.Realms && typeof MC.Realms.openModal === 'function') MC.Realms.openModal();
        } else if (fKind === 'replay') {
          controller.close(true);
          if (typeof cb.onOpenReplays === 'function') cb.onOpenReplays(fId);
          else if (MC.Replays && typeof MC.Replays.openBrowser === 'function') MC.Replays.openBrowser(MC.gameInstance || null);
        } else if (fKind === 'pack') {
          controller.close(true);
          if (typeof cb.onOpenPacks === 'function') cb.onOpenPacks(fId);
          else if (MC.Packs && typeof MC.Packs.openModal === 'function') MC.Packs.openModal(MC.gameInstance || null);
        } else if (fKind === 'worldmap') {
          controller.close(true);
          if (typeof cb.onOpenWorldMap === 'function') cb.onOpenWorldMap(fId);
          else if (MC.WorldMap && typeof MC.WorldMap.openModal === 'function') MC.WorldMap.openModal(MC.gameInstance || null);
        } else if (fKind === 'gallery') {
          activeTab = 'gallery';
          statusBanner = null;
          render();
          refreshActiveTab();
        }
        return;
      }

      var action = target.dataset.action;
      if (action === 'close') {
        controller.close();
      } else if (action === 'open-realms') {
        controller.close(true);
        if (typeof cb.onOpenRealms === 'function') cb.onOpenRealms();
        else if (MC.Realms && typeof MC.Realms.openModal === 'function') MC.Realms.openModal();
      } else if (action === 'open-replays') {
        controller.close(true);
        if (typeof cb.onOpenReplays === 'function') cb.onOpenReplays();
        else if (MC.Replays && typeof MC.Replays.openBrowser === 'function') MC.Replays.openBrowser(MC.gameInstance || null);
      } else if (action === 'open-packs') {
        controller.close(true);
        if (typeof cb.onOpenPacks === 'function') cb.onOpenPacks();
        else if (MC.Packs && typeof MC.Packs.openModal === 'function') MC.Packs.openModal(MC.gameInstance || null);
      } else if (action === 'invite-friends') {
        if (typeof cb.onOpenInviteFriends === 'function') cb.onOpenInviteFriends();
        else if (MC.Presence && typeof MC.Presence.openInviteModal === 'function') MC.Presence.openInviteModal(MC.gameInstance || null);
      } else if (action === 'refresh-rooms') {
        refreshActiveTab();
      } else if (action === 'quick-match') {
        listPublicRooms().then(function (r) {
          var rooms = r.rooms || [];
          if (rooms.length > 0) {
            controller.close(true);
            if (typeof cb.onQuickMatch === 'function') cb.onQuickMatch(rooms[0]);
            else if (typeof cb.onJoinRoom === 'function') cb.onJoinRoom(rooms[0].code, rooms[0]);
          } else {
            controller.close(true);
            if (typeof cb.onHostRoom === 'function') {
              cb.onHostRoom({ worldName: 'Quick Match World', worldMode: selectedMode, isPublic: true });
            }
          }
        });
      } else if (action === 'join-code') {
        var codeEl = root.querySelector('#ov-hub-join-code');
        var code = codeEl ? codeEl.value.trim().toUpperCase() : '';
        if (code.length < 4) {
          notify('Enter a valid 4-letter room code.', 'err');
          return;
        }
        controller.close(true);
        if (typeof cb.onJoinRoom === 'function') cb.onJoinRoom(code);
      } else if (action === 'host-room' || action === 'host-current-world') {
        var nameEl = root.querySelector('#ov-hub-room-name');
        var visEl = root.querySelector('#ov-hub-room-visibility');
        var wtEl = root.querySelector('#ov-hub-room-world-type');
        var pubEl = root.querySelector('#ov-hub-room-public');
        var rawVis = visEl ? String(visEl.value || '').trim().toLowerCase() : (pubEl ? (pubEl.checked ? 'public' : 'private') : 'public');
        var visibility = (rawVis === 'public' || rawVis === 'friends' || rawVis === 'private') ? rawVis : 'public';
        var worldType = wtEl ? String(wtEl.value || 'default').trim().toLowerCase() : 'default';
        var canHostCurrent = typeof cb.hasActiveWorld === 'function' ? Boolean(cb.hasActiveWorld()) : false;
        var isCurrent = action === 'host-current-world' && canHostCurrent;
        var opts = {
          worldName: (nameEl && nameEl.value.trim()) || (isCurrent ? '' : (MiniGames.getMode(selectedMode).name + ' Room')),
          worldMode: worldType,
          worldType: worldType,
          gameMode: selectedMode,
          minigame: (selectedMode === 'spleef' || selectedMode === 'build_battle' || selectedMode === 'skywars') ? selectedMode : '',
          useCurrentWorld: isCurrent,
          forceNewWorld: !isCurrent,
          visibility: visibility,
          isPublic: visibility === 'public'
        };
        controller.close(true);
        if (typeof cb.onHostRoom === 'function') cb.onHostRoom(opts);
      } else if (action === 'start-local-minigame') {
        controller.close(true);
        if (typeof cb.onStartMiniGame === 'function') cb.onStartMiniGame(selectedMode);
      } else if (action === 'submit-auth') {
        var uEl = root.querySelector('#ov-hub-auth-user');
        var pEl = root.querySelector('#ov-hub-auth-pass');
        var uname = uEl ? uEl.value.trim() : '';
        var pass = pEl ? pEl.value : '';
        var guestData = (typeof cb.onGetGuestData === 'function') ? cb.onGetGuestData() : null;
        var prom = authSubTab === 'login'
          ? login(uname, pass)
          : (authSubTab === 'upgrade' ? guestUpgrade(uname, pass, guestData) : register(uname, pass, guestData));
        prom.then(function (r) {
          if (r.ok) {
            if (typeof cb.onAuthChange === 'function') cb.onAuthChange(r.user);
            notify('Signed in as ' + r.user.username + '!', 'ok');
            refreshActiveTab();
          } else {
            notify(r.error || 'Authentication failed', 'err');
          }
        });
      } else if (action === 'logout') {
        logout().then(function () {
          if (typeof cb.onAuthChange === 'function') cb.onAuthChange(null);
          notify('Signed out.', 'info');
        });
      } else if (action === 'copy-friend-code') {
        if (state.user && state.user.friendCode && typeof navigator !== 'undefined' && navigator.clipboard) {
          navigator.clipboard.writeText(state.user.friendCode).catch(function () {});
        }
        notify('Copied Friend Code: ' + (state.user ? state.user.friendCode : ''), 'ok');
      } else if (action === 'save-bio') {
        var bioEl = root.querySelector('#ov-hub-bio');
        syncProfile({ bio: bioEl ? bioEl.value.trim() : '' }).then(function (r) {
          notify(r.ok ? 'Profile bio saved!' : r.error, r.ok ? 'ok' : 'err');
        });
      } else if (action === 'add-friend') {
        var addEl = root.querySelector('#ov-hub-add-friend');
        var fc = addEl ? addEl.value.trim() : '';
        if (!fc) return;
        addFriendByCode(fc).then(function (r) {
          if (r.ok) {
            cache.friends = r.friends || [];
            if (Array.isArray(r.pendingRequests)) cache.pendingRequests = r.pendingRequests;
            if (addEl) addEl.value = '';
            var addedName = (r.friend && r.friend.username) || fc;
            notify(r.pending ? ('Friend request sent to ' + addedName + '!') : ('Added ' + addedName + ' as a friend!'), 'ok');
          } else {
            notify(r.error || 'Could not add friend', 'err');
          }
        });
      } else if (action === 'search-gallery') {
        var qEl = root.querySelector('#ov-hub-gal-search');
        var sEl = root.querySelector('#ov-hub-gal-sort');
        galleryFilter.q = qEl ? qEl.value.trim() : '';
        galleryFilter.sort = sEl ? sEl.value : 'popular';
        refreshActiveTab();
      }
    });

    host.appendChild(root);
    render();

    var unsubPresenceFriends = null;
    if (MC.Presence && typeof MC.Presence.onFriendsChange === 'function') {
      try {
        unsubPresenceFriends = MC.Presence.onFriendsChange(function (liveFriends) {
          if (!root.classList.contains('open') || activeTab !== 'account') return;
          var byId = {};
          if (Array.isArray(liveFriends)) {
            for (var li = 0; li < liveFriends.length; li++) {
              if (liveFriends[li] && liveFriends[li].userId) byId[liveFriends[li].userId] = liveFriends[li];
            }
          }
          var changed = false;
          for (var fi = 0; fi < cache.friends.length; fi++) {
            var fr = cache.friends[fi];
            var live = fr && byId[fr.id];
            if (live) {
              var nextRoom = (live.joinType === 'room' && live.joinTarget) ? live.joinTarget : '';
              if (!fr.online || fr.currentRoom !== nextRoom) {
                cache.friends[fi] = Object.assign({}, fr, { online: true, currentRoom: nextRoom });
                changed = true;
              }
            }
          }
          if (changed) render();
        });
      } catch (_) {}
    }

    var controller = {
      open: function (tab, opts) {
        if (tab) activeTab = tab === 'profile' ? 'account' : tab;
        if (opts && opts.messageTarget) pendingMessageTarget = String(opts.messageTarget);
        statusBanner = null;
        root.classList.add('open');
        render();
        refreshActiveTab();
      },
      close: function (silent) {
        root.classList.remove('open');
        if (!silent && typeof cb.onClose === 'function') {
          try { cb.onClose(); } catch (_) {}
        }
      },
      setTab: function (tab) {
        activeTab = (tab === 'profile' ? 'account' : tab) || 'play';
        render();
        return refreshActiveTab();
      },
      openMessages: function (targetUsername) {
        pendingMessageTarget = targetUsername || null;
        activeTab = 'messages';
        statusBanner = null;
        root.classList.add('open');
        render();
      },
      refresh: refreshActiveTab,
      destroy: function () {
        destroyDmMount();
        if (unsubUnread) {
          try { unsubUnread(); } catch (_) {}
          unsubUnread = null;
        }
        if (unsubPresenceFriends) {
          try { unsubPresenceFriends(); } catch (_) {}
          unsubPresenceFriends = null;
        }
        if (root.parentNode) root.parentNode.removeChild(root);
      },
      getElement: function () {
        return root;
      }
    };

    return controller;
  }

  // ---------------------------------------------------------------------------
  // Public Facade (window.MC.Platform)
  // ---------------------------------------------------------------------------

  MC.Platform = {
    init: init,
    isOnline: function () { return state.online; },
    getUser: function () { return state.user ? Object.assign({}, state.user) : null; },
    getToken: function () { return state.token; },
    onAuthChange: function (cb) {
      if (typeof cb !== 'function') return function () {};
      state.authListeners.push(cb);
      return function () {
        var idx = state.authListeners.indexOf(cb);
        if (idx !== -1) state.authListeners.splice(idx, 1);
      };
    },
    register: register,
    guestUpgrade: guestUpgrade,
    login: login,
    logout: logout,
    getProfile: getProfile,
    lookupByFriendCode: lookupByFriendCode,
    syncProfile: syncProfile,
    heartbeat: heartbeat,
    addFriendByCode: addFriendByCode,
    addFriend: addFriendByCode,
    requestFriend: requestFriend,
    acceptFriendRequest: acceptFriendRequest,
    declineFriendRequest: declineFriendRequest,
    removeFriend: removeFriend,
    getFriends: getFriends,
    listGallery: listGallery,
    publishToGallery: publishToGallery,
    likeGalleryItem: likeGalleryItem,
    downloadGalleryItem: downloadGalleryItem,
    getLeaderboard: getLeaderboard,
    submitStats: submitStats,
    listPublicRooms: listPublicRooms,
    createOnlineRoom: createOnlineRoom,
    MiniGames: MiniGames,
    mountHub: mountHub
  };
})(typeof window !== 'undefined' ? (window.MC = window.MC || {}) : (globalThis.MC = globalThis.MC || {}));
