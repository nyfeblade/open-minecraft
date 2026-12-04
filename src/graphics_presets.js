(function (MC) {
  'use strict';

  var STORAGE_KEY = 'openvoxel_graphics_preset';
  var VALID_PRESETS = ['low', 'medium', 'high'];

  function getHighRenderScale() {
    var dpr = (typeof window !== 'undefined' && typeof window.devicePixelRatio === 'number' && window.devicePixelRatio > 0)
      ? window.devicePixelRatio
      : 1;
    return Math.min(dpr, 2);
  }

  var PRESET_DEFS = {
    low: {
      dynamicLight: false,
      waterReflections: false,
      waterCaustics: false,
      sunShafts: false,
      shadowSoftness: 0,
      renderScale: 0.85,
      maxParticles: 120
    },
    medium: {
      dynamicLight: true,
      waterReflections: true,
      waterCaustics: true,
      sunShafts: true,
      shadowSoftness: 1,
      renderScale: 1.0,
      maxParticles: 300
    },
    high: {
      dynamicLight: true,
      waterReflections: true,
      waterCaustics: true,
      sunShafts: true,
      shadowSoftness: 2,
      renderScale: 1.0,
      maxParticles: 600
    }
  };

  function normalizePresetName(name) {
    if (typeof name !== 'string') return null;
    var norm = name.trim().toLowerCase();
    for (var i = 0; i < VALID_PRESETS.length; i++) {
      if (VALID_PRESETS[i] === norm) return norm;
    }
    return null;
  }

  function loadStoredPreset() {
    try {
      if (typeof localStorage !== 'undefined' && localStorage && typeof localStorage.getItem === 'function') {
        var saved = localStorage.getItem(STORAGE_KEY);
        var valid = normalizePresetName(saved);
        if (valid) return valid;
      }
    } catch (_err) {
      // Ignore restricted storage environments
    }
    return 'medium';
  }

  function persistPreset(name) {
    try {
      if (typeof localStorage !== 'undefined' && localStorage && typeof localStorage.setItem === 'function') {
        localStorage.setItem(STORAGE_KEY, name);
      }
    } catch (_err) {
      // Ignore restricted storage environments
    }
  }

  function buildConfig(presetName) {
    var key = normalizePresetName(presetName) || currentPreset;
    var base = PRESET_DEFS[key];
    return {
      preset: key,
      dynamicLight: base.dynamicLight,
      waterReflections: base.waterReflections,
      waterCaustics: base.waterCaustics,
      sunShafts: base.sunShafts,
      shadowSoftness: base.shadowSoftness,
      renderScale: key === 'high' ? getHighRenderScale() : base.renderScale,
      maxParticles: base.maxParticles
    };
  }

  // Canonical handheld light emitter definitions keyed by normalized token
  var HELD_LIGHTS = {
    torch:            { radius: 11.5, r: 1.00, g: 0.76, b: 0.42, flicker: 0.08 },
    soul_torch:       { radius: 9.5,  r: 0.34, g: 0.88, b: 1.00, flicker: 0.07 },
    lantern:          { radius: 13.5, r: 1.00, g: 0.80, b: 0.48, flicker: 0.04 },
    soul_lantern:     { radius: 10.5, r: 0.36, g: 0.90, b: 1.00, flicker: 0.04 },
    glowstone:        { radius: 14.0, r: 1.00, g: 0.86, b: 0.56, flicker: 0.015 },
    sea_lantern:      { radius: 14.0, r: 0.68, g: 0.96, b: 0.98, flicker: 0.02 },
    jack_o_lantern:   { radius: 13.0, r: 1.00, g: 0.72, b: 0.32, flicker: 0.05 },
    redstone_torch:   { radius: 7.5,  r: 1.00, g: 0.28, b: 0.22, flicker: 0.06 },
    lava_bucket:      { radius: 14.5, r: 1.00, g: 0.46, b: 0.14, flicker: 0.06 },
    campfire:         { radius: 13.5, r: 1.00, g: 0.64, b: 0.28, flicker: 0.10 },
    soul_campfire:    { radius: 10.5, r: 0.30, g: 0.86, b: 1.00, flicker: 0.09 },
    amethyst_cluster: { radius: 7.0,  r: 0.76, g: 0.48, b: 1.00, flicker: 0.03 },
    blaze_rod:        { radius: 9.0,  r: 1.00, g: 0.66, b: 0.20, flicker: 0.07 },
    // Additional existing emissive items/blocks
    lava:             { radius: 14.5, r: 1.00, g: 0.46, b: 0.14, flicker: 0.06 },
    fire:             { radius: 12.5, r: 1.00, g: 0.62, b: 0.24, flicker: 0.11 },
    soul_fire:        { radius: 10.0, r: 0.32, g: 0.88, b: 1.00, flicker: 0.10 },
    shroomlight:      { radius: 13.5, r: 1.00, g: 0.78, b: 0.44, flicker: 0.02 },
    redstone_lamp_lit:{ radius: 13.5, r: 1.00, g: 0.80, b: 0.48, flicker: 0.01 },
    nether_star:      { radius: 12.0, r: 0.92, g: 0.94, b: 1.00, flicker: 0.05 },
    ender_chest:      { radius: 7.5,  r: 0.62, g: 0.34, b: 0.96, flicker: 0.04 },
    blaze_powder:     { radius: 7.0,  r: 1.00, g: 0.64, b: 0.18, flicker: 0.06 },
    eye_of_ender:     { radius: 7.5,  r: 0.38, g: 0.96, b: 0.72, flicker: 0.04 }
  };

  var NAME_ALIASES = {
    'jackolantern': 'jack_o_lantern',
    'jack_o_lantern': 'jack_o_lantern',
    'jack-o-lantern': 'jack_o_lantern',
    'lit_pumpkin': 'jack_o_lantern',
    'sealantern': 'sea_lantern',
    'soultorch': 'soul_torch',
    'soullantern': 'soul_lantern',
    'soulcampfire': 'soul_campfire',
    'redstonetorch': 'redstone_torch',
    'lavabucket': 'lava_bucket',
    'bucket_of_lava': 'lava_bucket',
    'amethystcluster': 'amethyst_cluster',
    'blazerod': 'blaze_rod',
    'glowstone_block': 'glowstone'
  };

  // Fallback numeric IDs matching MC.BLOCKS / MC.ITEMS in registry.js
  var FALLBACK_ID_MAP = {
    13: 'lava',
    32: 'torch',
    45: 'glowstone',
    54: 'fire',
    67: 'redstone_torch',
    72: 'redstone_lamp_lit',
    88: 'ender_chest',
    91: 'lantern',
    92: 'campfire',
    99: 'soul_fire',
    141: 'lava_bucket',
    169: 'blaze_rod',
    170: 'blaze_powder',
    171: 'eye_of_ender',
    206: 'shroomlight',
    320: 'nether_star'
  };

  var DYNAMIC_CONST_KEYS = [
    ['TORCH', 'torch'],
    ['SOUL_TORCH', 'soul_torch'],
    ['LANTERN', 'lantern'],
    ['SOUL_LANTERN', 'soul_lantern'],
    ['GLOWSTONE', 'glowstone'],
    ['SEA_LANTERN', 'sea_lantern'],
    ['JACK_O_LANTERN', 'jack_o_lantern'],
    ['REDSTONE_TORCH', 'redstone_torch'],
    ['LAVA_BUCKET', 'lava_bucket'],
    ['LAVA', 'lava'],
    ['CAMPFIRE', 'campfire'],
    ['SOUL_CAMPFIRE', 'soul_campfire'],
    ['AMETHYST_CLUSTER', 'amethyst_cluster'],
    ['BLAZE_ROD', 'blaze_rod'],
    ['BLAZE_POWDER', 'blaze_powder'],
    ['SHROOMLIGHT', 'shroomlight'],
    ['NETHER_STAR', 'nether_star'],
    ['REDSTONE_LAMP_LIT', 'redstone_lamp_lit'],
    ['FIRE', 'fire'],
    ['SOUL_FIRE', 'soul_fire'],
    ['ENDER_CHEST', 'ender_chest'],
    ['EYE_OF_ENDER', 'eye_of_ender']
  ];

  function cloneLightInfo(def) {
    if (!def) return null;
    return {
      radius: def.radius,
      r: def.r,
      g: def.g,
      b: def.b,
      flicker: def.flicker
    };
  }

  function normalizeItemToken(str) {
    return String(str)
      .trim()
      .toLowerCase()
      .replace(/^minecraft:/, '')
      .replace(/[\s\-']+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_|_$/g, '');
  }

  function lookupLightByName(str) {
    if (!str) return null;
    var norm = normalizeItemToken(str);
    if (!norm) return null;
    if (HELD_LIGHTS[norm]) return cloneLightInfo(HELD_LIGHTS[norm]);
    var compact = norm.replace(/_/g, '');
    if (NAME_ALIASES[norm] && HELD_LIGHTS[NAME_ALIASES[norm]]) {
      return cloneLightInfo(HELD_LIGHTS[NAME_ALIASES[norm]]);
    }
    if (NAME_ALIASES[compact] && HELD_LIGHTS[NAME_ALIASES[compact]]) {
      return cloneLightInfo(HELD_LIGHTS[NAME_ALIASES[compact]]);
    }
    return null;
  }

  function lookupLightById(id) {
    if (typeof id !== 'number' || !isFinite(id) || id <= 0) return null;
    var blocks = MC.BLOCKS;
    var items = MC.ITEMS;

    // 1. Resolve against live MC.BLOCKS / MC.ITEMS constants (supports v4 added IDs automatically)
    for (var i = 0; i < DYNAMIC_CONST_KEYS.length; i++) {
      var constKey = DYNAMIC_CONST_KEYS[i][0];
      var lightKey = DYNAMIC_CONST_KEYS[i][1];
      if ((blocks && blocks[constKey] === id) || (items && items[constKey] === id)) {
        return cloneLightInfo(HELD_LIGHTS[lightKey]);
      }
    }

    // 2. Resolve via MC.Registry metadata name (catches any newly registered block/item by display name)
    var reg = MC.Registry;
    if (reg) {
      var info = null;
      if (typeof reg.getBlockInfo === 'function') info = reg.getBlockInfo(id);
      if ((!info || !info.name) && typeof reg.getItemInfo === 'function') info = reg.getItemInfo(id);
      if (info && info.name) {
        var byRegName = lookupLightByName(info.name);
        if (byRegName) return byRegName;
      }
    }
    if (MC.BLOCK_DEFS && MC.BLOCK_DEFS[id] && MC.BLOCK_DEFS[id].name) {
      var byBDef = lookupLightByName(MC.BLOCK_DEFS[id].name);
      if (byBDef) return byBDef;
    }
    if (MC.ITEM_DEFS && MC.ITEM_DEFS[id] && MC.ITEM_DEFS[id].name) {
      var byIDef = lookupLightByName(MC.ITEM_DEFS[id].name);
      if (byIDef) return byIDef;
    }

    // 3. Fallback static numeric IDs
    var fbKey = FALLBACK_ID_MAP[id];
    if (fbKey && HELD_LIGHTS[fbKey]) {
      return cloneLightInfo(HELD_LIGHTS[fbKey]);
    }
    return null;
  }

  var currentPreset = loadStoredPreset();
  var listeners = [];

  var Graphics = {
    STORAGE_KEY: STORAGE_KEY,
    PRESETS: VALID_PRESETS.slice(),

    getPreset: function () {
      return currentPreset;
    },

    setPreset: function (name) {
      var valid = normalizePresetName(name);
      if (!valid) return currentPreset;
      var changed = (valid !== currentPreset);
      currentPreset = valid;
      persistPreset(valid);
      if (changed) {
        var cfg = buildConfig(valid);
        for (var i = 0; i < listeners.length; i++) {
          try {
            listeners[i](valid, cfg);
          } catch (_err) {
            // Isolate listener errors
          }
        }
      }
      return currentPreset;
    },

    getConfig: function (presetName) {
      return buildConfig(presetName);
    },

    onChange: function (fn) {
      if (typeof fn !== 'function') return function () {};
      if (listeners.indexOf(fn) === -1) {
        listeners.push(fn);
      }
      return function unsubscribe() {
        var idx = listeners.indexOf(fn);
        if (idx !== -1) listeners.splice(idx, 1);
      };
    },

    offChange: function (fn) {
      var idx = listeners.indexOf(fn);
      if (idx !== -1) listeners.splice(idx, 1);
    },

    getHeldLightInfo: function (itemIdOrName) {
      if (itemIdOrName === null || itemIdOrName === undefined) return null;
      if (typeof itemIdOrName === 'object') {
        if (typeof itemIdOrName.id === 'number') {
          var fromObjId = lookupLightById(itemIdOrName.id);
          if (fromObjId) return fromObjId;
        }
        if (typeof itemIdOrName.name === 'string') {
          return lookupLightByName(itemIdOrName.name);
        }
        return null;
      }
      if (typeof itemIdOrName === 'number') {
        return lookupLightById(itemIdOrName);
      }
      if (typeof itemIdOrName === 'string') {
        var trimmed = itemIdOrName.trim();
        if (/^\d+$/.test(trimmed)) {
          return lookupLightById(parseInt(trimmed, 10));
        }
        return lookupLightByName(trimmed);
      }
      return null;
    }
  };

  MC.Graphics = Graphics;
})(typeof window !== 'undefined' ? (window.MC = window.MC || {}) : (globalThis.MC = globalThis.MC || {}));
