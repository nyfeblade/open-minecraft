(function (MC) {
  'use strict';

  function hasOwn(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getItemInfoSafe(id) {
    if (!id) return null;
    if (MC.Registry && typeof MC.Registry.getItemInfo === 'function') {
      var info = MC.Registry.getItemInfo(id);
      if (info) return info;
    }
    if (MC.ITEM_DEFS && MC.ITEM_DEFS[id]) return MC.ITEM_DEFS[id];
    if (MC.BLOCK_DEFS && MC.BLOCK_DEFS[id]) return MC.BLOCK_DEFS[id];
    return null;
  }

  function getItemNameSafe(id) {
    var info = getItemInfoSafe(id);
    return (info && info.name) ? info.name : ('Item #' + id);
  }

  function getItemIconUrl(id) {
    if (!id) return null;
    if (MC.Textures && typeof MC.Textures.getItemIcon === 'function') {
      try {
        return MC.Textures.getItemIcon(id) || null;
      } catch (_) {
        return null;
      }
    }
    return null;
  }

  function renderItemIconHtml(id, sizePx) {
    var sz = sizePx || 32;
    var url = getItemIconUrl(id);
    var name = escapeHtml(getItemNameSafe(id));
    if (url) {
      return '<img class="mc-px-icon" src="' + url + '" alt="' + name + '" width="' + sz + '" height="' + sz + '" draggable="false" style="width:' + sz + 'px;height:' + sz + 'px;image-rendering:pixelated;display:block;pointer-events:none;">';
    }
    var abbr = name.replace(/[^A-Za-z0-9]/g, '').slice(0, 2).toUpperCase() || '??';
    return '<span class="mc-px-fallback" style="width:' + sz + 'px;height:' + sz + 'px;line-height:' + sz + 'px;">' + abbr + '</span>';
  }

  function playUiClick() {
    if (!MC.Audio) return;
    try {
      if (typeof MC.Audio.playClick === 'function') MC.Audio.playClick();
      else if (typeof MC.Audio.playEffect === 'function') MC.Audio.playEffect('ui_click');
    } catch (_) {}
  }

  function playAdvancementChime(frame) {
    if (!MC.Audio) return;
    var isChallenge = frame === 'challenge';
    try {
      if (typeof MC.Audio.playToastAdvancement === 'function') {
        MC.Audio.playToastAdvancement(isChallenge);
      } else if (typeof MC.Audio.playEffect === 'function') {
        MC.Audio.playEffect('totem_or_advancement', { isChallenge: isChallenge });
      } else if (typeof MC.Audio.playLevelUp === 'function') {
        MC.Audio.playLevelUp();
      }
    } catch (_) {}
  }

  // =========================================================================
  // Shared Pixel-Authentic Minecraft Stylesheet Injection (Zero Rounded Corners)
  // =========================================================================
  var stylesInjected = false;
  function ensureStyles() {
    if (stylesInjected || typeof document === 'undefined' || !document.head) return;
    if (document.getElementById('mc-adv-rb-styles')) {
      stylesInjected = true;
      return;
    }
    var style = document.createElement('style');
    style.id = 'mc-adv-rb-styles';
    style.textContent = [
      /* Shared pixel typography & tooltip */
      '.mc-adv-root,.mc-adv-root *,.mc-rb-panel,.mc-rb-panel *,.mc-adv-toast-host,.mc-adv-toast-host *,.mc-px-tooltip,.mc-px-tooltip *,.mc-rb-toggle-btn{box-sizing:border-box;border-radius:0!important;font-family:\'Minecraft\',monospace;}',
      '.mc-px-fallback{display:inline-block;text-align:center;font-weight:700;font-size:11px;color:#fff;background:#525252;border:2px solid #222;text-shadow:1px 1px 0 #000;}',

      /* Top-Right Slide-In Toast Host & Cards */
      '.mc-adv-toast-host{position:fixed;top:10px;right:10px;z-index:44;display:flex;flex-direction:column;gap:6px;pointer-events:none;width:320px;max-width:calc(100vw - 20px);}',
      '.mc-adv-toast{display:flex;align-items:center;gap:10px;padding:8px 10px;background:#212121;border:2px solid #000;box-shadow:inset 2px 2px 0 #555,inset -2px -2px 0 #141414,4px 4px 0 rgba(0,0,0,0.45);transform:translateX(120%);opacity:0;transition:transform 260ms steps(8,end),opacity 180ms linear;pointer-events:auto;}',
      '.mc-adv-toast.visible{transform:translateX(0);opacity:1;}',
      '.mc-adv-toast.leaving{transform:translateX(120%);opacity:0;}',
      '.mc-adv-toast.frame-challenge{border-color:#000;box-shadow:inset 2px 2px 0 #a800a8,inset -2px -2px 0 #3f003f,4px 4px 0 rgba(0,0,0,0.55);}',
      '.mc-adv-toast.frame-goal{box-shadow:inset 2px 2px 0 #4fb8b8,inset -2px -2px 0 #1b4d4d,4px 4px 0 rgba(0,0,0,0.5);}',
      '.mc-adv-toast-icon{width:36px;height:36px;flex:0 0 36px;display:flex;align-items:center;justify-content:center;background:#373737;border:2px solid #000;box-shadow:inset 2px 2px 0 #1d1d1d,inset -2px -2px 0 #666;}',
      '.mc-adv-toast-body{min-width:0;flex:1;}',
      '.mc-adv-toast-header{font-size:12px;font-weight:700;line-height:1.2;color:#ffff00;text-shadow:2px 2px 0 #000;letter-spacing:0.2px;}',
      '.mc-adv-toast.frame-goal .mc-adv-toast-header{color:#55ffff;}',
      '.mc-adv-toast.frame-challenge .mc-adv-toast-header{color:#ff55ff;}',
      '.mc-adv-toast-title{font-size:13px;font-weight:700;line-height:1.25;color:#ffffff;text-shadow:2px 2px 0 #000;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}',

      /* Advancements Fullscreen Backdrop & Beveled Window */
      '.mc-adv-root{position:fixed;inset:0;z-index:9400;background:rgba(0,0,0,0.72);display:none;align-items:center;justify-content:center;padding:16px;}',
      '.mc-adv-root.open{display:flex;}',
      '.mc-adv-shell{width:760px;max-width:calc(100vw - 24px);display:flex;flex-direction:column;user-select:none;}',

      /* Notched Top Tabs */
      '.mc-adv-tabs{display:flex;align-items:flex-end;gap:4px;padding-left:6px;position:relative;z-index:2;margin-bottom:-2px;}',
      '.mc-adv-tab{display:flex;align-items:center;gap:6px;padding:6px 10px;background:#8b8b8b;color:#222;border:2px solid #000;border-bottom:2px solid #000;box-shadow:inset 2px 2px 0 #b8b8b8,inset -2px 0 0 #555;cursor:pointer;font-size:12px;font-weight:700;line-height:1;}',
      '.mc-adv-tab:hover{background:#a3a3a3;}',
      '.mc-adv-tab.active{background:#c6c6c6;color:#111;border-bottom:2px solid #c6c6c6;box-shadow:inset 2px 2px 0 #ffffff,inset -2px 0 0 #555;padding-bottom:8px;}',
      '.mc-adv-tab-count{font-size:10px;color:#3f3f3f;}',

      /* Main Beveled Panel */
      '.mc-adv-window{background:#c6c6c6;border:2px solid #000;box-shadow:inset 2px 2px 0 #ffffff,inset -2px -2px 0 #555555,6px 6px 0 rgba(0,0,0,0.55);padding:10px;position:relative;z-index:1;}',
      '.mc-adv-header{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;padding:0 2px;}',
      '.mc-adv-title{font-size:15px;font-weight:700;color:#202020;}',
      '.mc-adv-stats{font-size:12px;font-weight:700;color:#3a3a3a;margin-left:auto;margin-right:8px;}',
      '.mc-adv-close{width:24px;height:24px;background:#c6c6c6;color:#222;border:2px solid #000;box-shadow:inset 2px 2px 0 #fff,inset -2px -2px 0 #555;font-weight:700;font-size:13px;cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0;}',
      '.mc-adv-close:hover{background:#d8d8d8;}',
      '.mc-adv-close:active{box-shadow:inset 2px 2px 0 #555,inset -2px -2px 0 #fff;}',

      /* Pannable Textured Tree Viewport */
      '.mc-adv-viewport{position:relative;width:100%;height:420px;max-height:calc(100vh - 180px);overflow:hidden;border:2px solid #000;box-shadow:inset 2px 2px 0 #373737,inset -2px -2px 0 #ffffff;cursor:grab;background-color:#262626;}',
      '.mc-adv-viewport.dragging{cursor:grabbing;}',
      '.mc-adv-viewport.tab-story{background-image:linear-gradient(45deg,#2a2a2a 25%,transparent 25%),linear-gradient(-45deg,#2a2a2a 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#222 75%),linear-gradient(-45deg,transparent 75%,#222 75%);background-size:32px 32px;background-position:0 0,0 16px,16px -16px,-16px 0;}',
      '.mc-adv-viewport.tab-nether{background-color:#331515;background-image:linear-gradient(45deg,#3e1919 25%,transparent 25%),linear-gradient(-45deg,#2b1010 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#3b1717 75%),linear-gradient(-45deg,transparent 75%,#250d0d 75%);background-size:32px 32px;background-position:0 0,0 16px,16px -16px,-16px 0;}',
      '.mc-adv-viewport.tab-end{background-color:#272430;background-image:linear-gradient(45deg,#312d3c 25%,transparent 25%),linear-gradient(-45deg,#221f2a 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#2d2a38 75%),linear-gradient(-45deg,transparent 75%,#1d1a24 75%);background-size:32px 32px;background-position:0 0,0 16px,16px -16px,-16px 0;}',
      '.mc-adv-viewport.tab-adventure{background-color:#232823;background-image:linear-gradient(90deg,#2d332d 1px,transparent 1px),linear-gradient(#2d332d 1px,transparent 1px);background-size:32px 16px;}',
      '.mc-adv-viewport.tab-husbandry{background-color:#2f2217;background-image:linear-gradient(45deg,#3a2a1c 25%,transparent 25%),linear-gradient(-45deg,#261b12 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#352619 75%),linear-gradient(-45deg,transparent 75%,#21170f 75%);background-size:32px 32px;background-position:0 0,0 16px,16px -16px,-16px 0;}',
      '.mc-adv-canvas{position:absolute;top:0;left:0;transform-origin:0 0;}',
      '.mc-adv-lines{position:absolute;top:0;left:0;pointer-events:none;}',
      '.mc-adv-line{position:absolute;background:#ffffff;border:1px solid #000;pointer-events:none;}',
      '.mc-adv-line.unlocked{background:#f2c94c;}',

      /* Advancement Frame Nodes */
      '.mc-adv-node{position:absolute;width:48px;height:48px;display:flex;align-items:center;justify-content:center;cursor:pointer;background:#4c4c4c;border:2px solid #000;box-shadow:inset 2px 2px 0 #7b7b7b,inset -2px -2px 0 #262626;transition:none;}',
      '.mc-adv-node:hover{filter:brightness(1.18);}',
      '.mc-adv-node.unlocked{background:#d4961a;box-shadow:inset 2px 2px 0 #ffe98a,inset -2px -2px 0 #734800;}',
      '.mc-adv-node.frame-goal{outline:2px solid #000;outline-offset:1px;background:#3a4a4f;box-shadow:inset 3px 3px 0 #6f868e,inset -3px -3px 0 #1f292c;}',
      '.mc-adv-node.frame-goal.unlocked{background:#1b8f8f;box-shadow:inset 3px 3px 0 #7ef7f7,inset -3px -3px 0 #0c4d4d;}',
      '.mc-adv-node.frame-challenge{background:#3a2240;border:2px solid #a800a8;box-shadow:inset 2px 2px 0 #7e3d8e,inset -2px -2px 0 #1d0c21,0 0 0 2px #000;}',
      '.mc-adv-node.frame-challenge.unlocked{background:#7d108c;border:2px solid #ff55ff;box-shadow:inset 2px 2px 0 #ff9dff,inset -2px -2px 0 #3f0047,0 0 0 2px #000;}',
      '.mc-adv-node.locked img{filter:brightness(0.75) saturate(0.65);}',
      '.mc-adv-footer{display:flex;justify-content:space-between;align-items:center;margin-top:6px;font-size:11px;color:#333;}',

      /* Classic Minecraft Purple-Bordered Tooltip (#100010 + #5000ff) */
      '.mc-px-tooltip{position:fixed;z-index:9800;pointer-events:none;display:none;max-width:290px;padding:7px 9px;background:rgba(16,0,16,0.96);border:2px solid #000000;box-shadow:inset 0 0 0 2px #5000ff;color:#ffffff;font-size:12px;line-height:1.35;}',
      '.mc-px-tooltip.visible{display:block;}',
      '.mc-px-tt-title{font-weight:700;font-size:13px;color:#ffff55;text-shadow:2px 2px 0 #000;margin-bottom:3px;}',
      '.mc-px-tt-title.goal{color:#55ffff;}',
      '.mc-px-tt-title.challenge{color:#ff55ff;}',
      '.mc-px-tt-title.recipe{color:#ffffff;}',
      '.mc-px-tt-desc{color:#e0e0e0;font-size:11px;margin-bottom:4px;}',
      '.mc-px-tt-meta{display:flex;justify-content:space-between;gap:10px;font-size:11px;border-top:1px solid #301060;padding-top:4px;margin-top:4px;}',
      '.mc-px-tt-done{color:#55ff55;font-weight:700;}',
      '.mc-px-tt-locked{color:#aaaaaa;}',
      '.mc-px-tt-xp{color:#80ff20;font-weight:700;}',
      '.mc-px-tt-ing-ok{color:#55ff55;font-size:11px;}',
      '.mc-px-tt-ing-miss{color:#ff5555;font-size:11px;}',

      /* Interactive Crafting Recipe Book Panel & Green Pixel Book Button */
      '.mc-rb-toggle-btn{width:36px;height:32px;background:#c6c6c6;border:2px solid #000;box-shadow:inset 2px 2px 0 #ffffff,inset -2px -2px 0 #555555;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;padding:0;}',
      '.mc-rb-toggle-btn:hover{background:#d4d4d4;}',
      '.mc-rb-toggle-btn.active{background:#a9d08e;box-shadow:inset 2px 2px 0 #e2f5d4,inset -2px -2px 0 #3f6b29;}',
      '.mc-rb-book-icon{width:20px;height:18px;background:#2f8f34;border:2px solid #000;box-shadow:inset 2px 2px 0 #5cd65c,inset -2px -2px 0 #1b521e;position:relative;display:block;}',
      '.mc-rb-book-icon::after{content:"";position:absolute;left:7px;top:1px;bottom:1px;width:2px;background:#f4ead5;}',

      '.mc-rb-wrap{display:flex;align-items:flex-start;user-select:none;}',
      '.mc-rb-tabs{display:flex;flex-direction:column;gap:3px;margin-right:-2px;padding-top:8px;z-index:2;}',
      '.mc-rb-tab{width:34px;height:34px;background:#8b8b8b;border:2px solid #000;border-right:2px solid #000;box-shadow:inset 2px 2px 0 #b8b8b8,inset 0 -2px 0 #555;cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0;}',
      '.mc-rb-tab:hover{background:#a3a3a3;}',
      '.mc-rb-tab.active{width:38px;background:#c6c6c6;border-right:2px solid #c6c6c6;box-shadow:inset 2px 2px 0 #ffffff,inset 0 -2px 0 #555;}',
      '.mc-rb-panel{width:266px;background:#c6c6c6;border:2px solid #000;box-shadow:inset 2px 2px 0 #ffffff,inset -2px -2px 0 #555555,4px 4px 0 rgba(0,0,0,0.45);padding:8px;display:flex;flex-direction:column;gap:6px;z-index:1;}',
      '.mc-rb-topbar{display:flex;align-items:center;gap:4px;}',
      '.mc-rb-search{flex:1;min-width:0;height:24px;background:#000000;color:#ffffff;border:2px solid #555555;box-shadow:inset 1px 1px 0 #222;padding:2px 6px;font-size:12px;outline:none;}',
      '.mc-rb-search::placeholder{color:#888888;}',
      '.mc-rb-craftable-btn{height:24px;padding:0 6px;background:#8b8b8b;color:#ffffff;border:2px solid #000;box-shadow:inset 2px 2px 0 #b5b5b5,inset -2px -2px 0 #4a4a4a;font-size:10px;font-weight:700;cursor:pointer;white-space:nowrap;text-shadow:1px 1px 0 #000;}',
      '.mc-rb-craftable-btn.on{background:#3b8526;box-shadow:inset 2px 2px 0 #6cc349,inset -2px -2px 0 #1e4d12;}',
      '.mc-rb-cat-label{font-size:11px;font-weight:700;color:#2e2e2e;display:flex;justify-content:space-between;align-items:center;}',
      '.mc-rb-grid{display:grid;grid-template-columns:repeat(5,1fr);gap:4px;max-height:240px;overflow-y:auto;padding:4px;background:#727272;border:2px solid #000;box-shadow:inset 2px 2px 0 #373737,inset -2px -2px 0 #b0b0b0;}',
      '.mc-rb-slot{position:relative;width:40px;height:40px;background:#8b8b8b;border:2px solid #373737;box-shadow:inset 2px 2px 0 #555555,inset -2px -2px 0 #d4d4d4;display:flex;align-items:center;justify-content:center;cursor:pointer;padding:0;}',
      '.mc-rb-slot:hover{background:#a6a6a6;}',
      '.mc-rb-slot.uncraftable{background:#7d4d4d;border:2px solid #b83232;box-shadow:inset 2px 2px 0 #521f1f,inset -2px -2px 0 #d96666;}',
      '.mc-rb-slot.uncraftable:hover{background:#8f5858;}',
      '.mc-rb-slot-count{position:absolute;right:2px;bottom:1px;font-size:10px;font-weight:700;color:#ffffff;text-shadow:1px 1px 0 #000;pointer-events:none;}',
      '.mc-rb-empty{grid-column:1 / -1;padding:18px 6px;text-align:center;color:#e0e0e0;font-size:11px;text-shadow:1px 1px 0 #000;}',
      '.mc-rb-hint{font-size:10px;color:#333;text-align:center;}'
    ].join('\n');
    document.head.appendChild(style);
    stylesInjected = true;
  }

  var sharedTooltipEl = null;
  function getTooltipEl() {
    if (typeof document === 'undefined' || !document.body) return null;
    ensureStyles();
    if (!sharedTooltipEl || !sharedTooltipEl.parentNode) {
      sharedTooltipEl = document.getElementById('mc-px-tooltip');
      if (!sharedTooltipEl) {
        sharedTooltipEl = document.createElement('div');
        sharedTooltipEl.id = 'mc-px-tooltip';
        sharedTooltipEl.className = 'mc-px-tooltip';
        document.body.appendChild(sharedTooltipEl);
      }
    }
    return sharedTooltipEl;
  }

  function showTooltip(html, clientX, clientY) {
    var el = getTooltipEl();
    if (!el) return;
    el.innerHTML = html;
    el.classList.add('visible');
    positionTooltip(clientX, clientY);
  }

  function positionTooltip(clientX, clientY) {
    var el = getTooltipEl();
    if (!el || !el.classList.contains('visible')) return;
    var vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
    var vh = typeof window !== 'undefined' ? window.innerHeight : 768;
    var w = el.offsetWidth || 220;
    var h = el.offsetHeight || 80;
    var x = (clientX || 0) + 14;
    var y = (clientY || 0) + 14;
    if (x + w > vw - 8) x = (clientX || 0) - w - 14;
    if (y + h > vh - 8) y = (clientY || 0) - h - 14;
    x = Math.max(8, Math.min(Math.max(8, vw - w - 8), x));
    y = Math.max(8, Math.min(Math.max(8, vh - h - 8), y));
    el.style.left = Math.round(x) + 'px';
    el.style.top = Math.round(y) + 'px';
  }

  function hideTooltip() {
    if (sharedTooltipEl) {
      sharedTooltipEl.classList.remove('visible');
    }
  }

  // =========================================================================
  // SYSTEM 1: MC.Advancements (52 Authentic Advancements across 5 Classic Tabs)
  // =========================================================================
  var TABS = Object.freeze([
    Object.freeze({ id: 'story',     title: 'Minecraft', label: 'Minecraft', iconId: 1,   iconItem: 1   }),
    Object.freeze({ id: 'nether',    title: 'Nether',    label: 'Nether',    iconId: 44,  iconItem: 44  }),
    Object.freeze({ id: 'end',       title: 'The End',   label: 'The End',   iconId: 60,  iconItem: 60  }),
    Object.freeze({ id: 'adventure', title: 'Adventure', label: 'Adventure', iconId: 136, iconItem: 136 }),
    Object.freeze({ id: 'husbandry', title: 'Husbandry', label: 'Husbandry', iconId: 240, iconItem: 240 })
  ]);

  function defAdv(id, tab, parent, title, description, iconItem, frame, xpReward, x, y) {
    var cleanFrame = (frame === 'challenge' || frame === 'goal') ? frame : 'task';
    return Object.freeze({
      id: id,
      tab: tab,
      parent: parent || null,
      title: title,
      description: description,
      desc: description,
      iconItem: iconItem,
      iconId: iconItem,
      frame: cleanFrame,
      challenge: cleanFrame === 'challenge',
      xpReward: xpReward,
      x: x,
      y: y
    });
  }

  var LIST = Object.freeze([
    // --- Minecraft (Story) — 20 advancements ---
    defAdv('root',             'story', null,              'Minecraft',              'The heart and story of the game',                                         1,   'task',      10,  0, 2),
    defAdv('mine_wood',        'story', 'root',            'Getting Wood',           'Attack a tree until a block of wood pops out',                            14,  'task',      10,  1, 1),
    defAdv('craft_bench',      'story', 'mine_wood',       'Benchmaking',            'Craft a workbench with four blocks of wooden planks',                     28,  'task',      15,  2, 0),
    defAdv('craft_pickaxe',    'story', 'craft_bench',     'Time to Mine!',          'Use planks and sticks to make a pickaxe',                                 110, 'task',      15,  3, 0),
    defAdv('stone_age',        'story', 'root',            'Stone Age',              'Mine Stone with your new Pickaxe',                                        4,   'task',      15,  1, 2),
    defAdv('upgrade_tools',    'story', 'stone_age',       'Getting an Upgrade',     'Construct a better Pickaxe',                                              111, 'task',      20,  2, 2),
    defAdv('craft_furnace',    'story', 'stone_age',       'Hot Topic',              'Construct a Furnace out of eight Cobblestone blocks',                     29,  'task',      15,  2, 3),
    defAdv('smelt_iron',       'story', 'upgrade_tools',   'Acquire Hardware',       'Smelt an Iron Ingot',                                                     102, 'task',      25,  3, 2),
    defAdv('equip_armor',      'story', 'smelt_iron',      'Suit Up',                'Protect yourself with a piece of Iron armor',                             147, 'task',      25,  4, 0),
    defAdv('shield_block',     'story', 'equip_armor',     'Not Today, Thank You',   'Deflect a projectile or attack with a Shield',                            187, 'task',      30,  5, 0),
    defAdv('hot_stuff',        'story', 'smelt_iron',      'Hot Stuff',              'Fill a Bucket with Lava',                                                 141, 'task',      25,  4, 1),
    defAdv('iron_pickaxe',     'story', 'smelt_iron',      "Isn't It Iron Pick",     'Upgrade your Pickaxe to Iron',                                            112, 'task',      30,  4, 2),
    defAdv('anvil_use',        'story', 'smelt_iron',      'Heavy Metal',            'Repair, rename, or combine gear on an Anvil',                             74,  'task',      30,  4, 3),
    defAdv('obsidian',         'story', 'iron_pickaxe',    'Ice Bucket Challenge',   'Obtain a block of Obsidian',                                              43,  'task',      40,  5, 1),
    defAdv('mine_diamond',     'story', 'iron_pickaxe',    'Diamonds!',              'Acquire diamonds',                                                        104, 'task',      50,  5, 2),
    defAdv('diamond_armor',    'story', 'mine_diamond',    'Cover Me with Diamonds', 'Diamond armor saves lives',                                               151, 'goal',      75,  6, 2),
    defAdv('enchant_item',     'story', 'mine_diamond',    'Enchanter',              'Enchant an item at an Enchanting Table',                                  63,  'task',      50,  6, 3),
    defAdv('enter_nether',     'story', 'obsidian',        'We Need to Go Deeper',   'Build, light and enter a Nether Portal',                                  138, 'task',      50,  6, 1),
    defAdv('follow_ender_eye', 'story', 'enter_nether',    'Eye Spy',                'Follow an Eye of Ender',                                                  171, 'task',      50,  7, 1),
    defAdv('enter_end',        'story', 'follow_ender_eye','The End?',               'Enter the End Portal',                                                    60,  'task',      75,  8, 1),

    // --- Nether — 9 advancements ---
    defAdv('nether_root',          'nether', null,                   'Nether',                'Bring summer clothes',                                              44,  'task',      20,  0, 2),
    defAdv('return_to_sender',     'nether', 'nether_root',          'Return to Sender',      'Destroy a Ghast with a fireball',                                   172, 'challenge', 50,  1, 0),
    defAdv('find_fortress',        'nether', 'nether_root',          'A Terrible Fortress',   'Break your way into a Nether Fortress',                             76,  'task',      30,  1, 1),
    defAdv('get_blaze_rod',        'nether', 'find_fortress',        'Into Fire',             'Relieve a Blaze of its rod',                                        169, 'task',      40,  2, 1),
    defAdv('brew_potion',          'nether', 'get_blaze_rod',        'Local Brewery',         'Brew a Potion',                                                     312, 'task',      40,  3, 1),
    defAdv('summon_wither',        'nether', 'find_fortress',        'Withering Heights',     'Summon the Wither',                                                 301, 'challenge', 75,  2, 2),
    defAdv('kill_wither',          'nether', 'summon_wither',        'Beaconator',            'Defeat the Wither and claim its Nether Star',                       320, 'challenge', 150, 3, 2),
    defAdv('hidden_in_the_depths', 'nether', 'nether_root',          'Hidden in the Depths',  'Obtain Ancient Debris or deep Nether Basalt & Quartz',              211, 'task',      50,  1, 3),
    defAdv('cover_me_in_debris',   'nether', 'hidden_in_the_depths', 'Cover Me in Debris',    'Get a full suit of top-tier Diamond or Netherite armor',            151, 'challenge', 100, 2, 3),

    // --- The End — 5 advancements ---
    defAdv('end_root',      'end', null,          'The End',             'Or the beginning?',                                   60,  'task',      25,  0, 1),
    defAdv('kill_dragon',   'end', 'end_root',    'Free the End',        'Good luck',                                           125, 'challenge', 200, 1, 1),
    defAdv('dragon_egg',    'end', 'kill_dragon', 'The Next Generation', 'Hold the Dragon Egg',                                 73,  'goal',      100, 2, 0),
    defAdv('equip_elytra',  'end', 'kill_dragon', "Sky's the Limit",     'Find Elytra and soar through the sky',                322, 'goal',      100, 2, 1),
    defAdv('ender_storage', 'end', 'kill_dragon', 'Remote Getaway',      'Craft an Ender Chest to store treasures safely',      88,  'task',      50,  2, 2),

    // --- Adventure — 12 advancements ---
    defAdv('adventure_root',   'adventure', null,             'Adventure',        'Adventure, exploration and combat',                                136, 'task',      10,  0, 2),
    defAdv('kill_mob',         'adventure', 'adventure_root', 'Monster Hunter',   'Kill any hostile monster',                                         124, 'task',      25,  1, 0),
    defAdv('shoot_bow',        'adventure', 'kill_mob',       'Take Aim',         'Shoot something with an Arrow',                                    137, 'task',      25,  2, 0),
    defAdv('trade_villager',   'adventure', 'adventure_root', 'What a Deal!',     'Successfully trade with a Villager',                               176, 'task',      25,  1, 1),
    defAdv('hired_help',       'adventure', 'trade_villager', 'Hired Help',       'Summon an Iron Golem to help defend a village',                    228, 'goal',      50,  2, 1),
    defAdv('sneak_100',        'adventure', 'adventure_root', 'Sneak 100',        'Sneak near a Sculk Sensor or enter the Deep Dark',                 107, 'task',      40,  1, 2),
    defAdv('it_spreads',       'adventure', 'sneak_100',      'It Spreads',       'Kill a mob near a Sculk Catalyst or harvest Sculk',                189, 'challenge', 60,  2, 2),
    defAdv('sound_of_silence', 'adventure', 'it_spreads',     'Sound of Silence', 'Defeat the Warden in the depths of the Deep Dark',                 350, 'challenge', 200, 3, 2),
    defAdv('master_builder',   'adventure', 'adventure_root', 'Master Builder',   'Paste a structure blueprint into your world',                      79,  'goal',      40,  1, 3),
    defAdv('social_butterfly', 'adventure', 'adventure_root', 'Social Butterfly', 'Join or host a Multiplayer room',                                  239, 'goal',      35,  1, 4),
    defAdv('ride_minecart',    'adventure', 'adventure_root', 'On A Rail',        'Travel by Minecart along a rail track',                            321, 'challenge', 50,  1, 5),
    defAdv('play_jukebox',     'adventure', 'adventure_root', 'Music to My Ears', 'Play a Music Disc in a Jukebox',                                   89,  'task',      25,  1, 6),

    // --- Husbandry — 6 advancements ---
    defAdv('husbandry_root', 'husbandry', null,             'Husbandry',               'The world is full of friends and food',                       240, 'task',      10,  0, 1),
    defAdv('breed_animal',   'husbandry', 'husbandry_root', 'The Parrots and the Bats','Breed two animals together',                                  178, 'task',      25,  1, 0),
    defAdv('seedy_place',    'husbandry', 'husbandry_root', 'A Seedy Place',           'Plant a seed and watch it grow',                              177, 'task',      20,  1, 1),
    defAdv('balanced_diet',  'husbandry', 'seedy_place',    'A Balanced Diet',         'Eat 5 different edible foods to stay healthy',                181, 'challenge', 100, 2, 1),
    defAdv('catch_fish',     'husbandry', 'husbandry_root', 'Fishy Business',          'Catch a fish with a Fishing Rod',                             327, 'task',      25,  1, 2),
    defAdv('tame_wolf',      'husbandry', 'husbandry_root', 'Best Friends Forever',    'Tame an animal',                                              155, 'task',      25,  1, 3)
  ]);

  var BY_ID = Object.create(null);
  var BY_TAB = Object.create(null);
  var CHILDREN = Object.create(null);
  var TAB_IDS = [];

  (function buildIndexes() {
    var i, tab, adv;
    for (i = 0; i < TABS.length; i++) {
      tab = TABS[i];
      TAB_IDS.push(tab.id);
      BY_TAB[tab.id] = [];
    }
    for (i = 0; i < LIST.length; i++) {
      adv = LIST[i];
      BY_ID[adv.id] = adv;
      CHILDREN[adv.id] = [];
      if (!BY_TAB[adv.tab]) BY_TAB[adv.tab] = [];
      BY_TAB[adv.tab].push(adv);
    }
    for (i = 0; i < LIST.length; i++) {
      adv = LIST[i];
      if (adv.parent && CHILDREN[adv.parent]) {
        CHILDREN[adv.parent].push(adv);
      }
    }
  })();

  // Canonical ID lookup sets (aligned with src/registry.js)
  var LOG_IDS = { 14: 1, 17: 1, 20: 1, 190: 1, 194: 1, 199: 1, 203: 1, 208: 1 };
  var STONE_IDS = { 3: 1, 4: 1, 242: 1 };
  var ALL_PICKAXE_IDS = { 110: 1, 111: 1, 112: 1, 113: 1 };
  var UPGRADED_PICKAXE_IDS = { 111: 1, 112: 1, 113: 1 };
  var ARMOR_IDS = { 142: 1, 143: 1, 144: 1, 145: 1, 146: 1, 147: 1, 148: 1, 149: 1, 150: 1, 151: 1, 152: 1, 153: 1, 322: 1 };
  var DIAMOND_ARMOR_IDS = { 150: 1, 151: 1, 152: 1, 153: 1 };
  var POTION_IDS = { 311: 1, 312: 1, 313: 1, 314: 1, 315: 1, 316: 1, 317: 1, 318: 1 };
  var SCULK_IDS = { 107: 1, 108: 1, 189: 1, 253: 1, 254: 1 };
  var CROP_IDS = { 64: 1, 65: 1, 77: 1, 177: 1, 300: 1 };
  var FOOD_IDS = {
    130: 1, 131: 1, 132: 1, 133: 1, 134: 1, 135: 1,
    156: 1, 157: 1, 159: 1, 160: 1, 161: 1, 162: 1, 163: 1,
    180: 1, 181: 1, 302: 1, 305: 1, 306: 1, 328: 1, 329: 1, 330: 1, 331: 1, 348: 1
  };
  var HOSTILE_MOBS = {
    zombie: 1, baby_zombie: 1, chicken_jockey: 1, skeleton: 1, spider: 1, creeper: 1,
    enderman: 1, slime: 1, witch: 1, ghast: 1, zombified_piglin: 1, blaze: 1,
    magma_cube: 1, ender_dragon: 1, dragon: 1, wither: 1, wither_skeleton: 1, warden: 1
  };
  var BALANCED_DIET_TARGET = 5;

  // Mutable runtime state
  var unlockedMap = Object.create(null);
  var eatenFoods = Object.create(null);
  var totalXpEarned = 0;
  var toastQueue = [];
  var listeners = [];
  var xpHandler = null;
  var currentWorldId = 'default';
  var autoPersist = true;
  var STORAGE_PREFIX = 'openvoxel_advancements_v2_';

  function normalizeTabId(tabId) {
    if (typeof tabId !== 'string') return 'story';
    var s = tabId.trim().toLowerCase();
    if (s === 'minecraft' || s === 'story') return 'story';
    if (s === 'the_end' || s === 'the end' || s === 'end') return 'end';
    if (hasOwn(BY_TAB, s)) return s;
    return 'story';
  }

  function extractId(payload) {
    if (typeof payload === 'number' && isFinite(payload)) return payload;
    if (!payload || typeof payload !== 'object') return -1;
    if (typeof payload.id === 'number') return payload.id;
    if (typeof payload.itemId === 'number') return payload.itemId;
    if (typeof payload.blockId === 'number') return payload.blockId;
    if (typeof payload.foodId === 'number') return payload.foodId;
    if (typeof payload.resultId === 'number') return payload.resultId;
    return -1;
  }

  function extractString(payload, keys) {
    if (typeof payload === 'string') return payload.trim().toLowerCase();
    if (!payload || typeof payload !== 'object') return '';
    for (var i = 0; i < keys.length; i++) {
      var v = payload[keys[i]];
      if (typeof v === 'string' && v.trim().length > 0) {
        return v.trim().toLowerCase();
      }
    }
    return '';
  }

  function isHostileMob(mobType, payload) {
    if (payload && typeof payload === 'object') {
      if (payload.hostile === true) return true;
      if (payload.hostile === false) return false;
    }
    if (!mobType) return false;
    return !!HOSTILE_MOBS[mobType];
  }

  function isFoodItem(id) {
    if (FOOD_IDS[id]) return true;
    var info = getItemInfoSafe(id);
    return !!(info && info.food > 0);
  }

  function getById(id) {
    if (typeof id !== 'string') return null;
    return hasOwn(BY_ID, id) ? BY_ID[id] : null;
  }

  function getByTab(tabId) {
    var norm = normalizeTabId(tabId);
    if (!hasOwn(BY_TAB, norm)) return [];
    return BY_TAB[norm].slice();
  }

  function getParent(id) {
    var adv = getById(id);
    if (!adv || !adv.parent) return null;
    return getById(adv.parent);
  }

  function getChildren(id) {
    if (typeof id !== 'string' || !hasOwn(CHILDREN, id)) return [];
    return CHILDREN[id].slice();
  }

  function getPrerequisites(id) {
    var adv = getById(id);
    if (!adv) return [];
    var chain = [];
    var seen = Object.create(null);
    seen[adv.id] = true;
    var cur = adv.parent ? getById(adv.parent) : null;
    while (cur && !seen[cur.id]) {
      seen[cur.id] = true;
      chain.push(cur);
      cur = cur.parent ? getById(cur.parent) : null;
    }
    chain.reverse();
    return chain;
  }

  function isUnlocked(id) {
    return typeof id === 'string' && hasOwn(unlockedMap, id);
  }

  function getUnlockedCount() {
    var count = 0;
    for (var i = 0; i < LIST.length; i++) {
      if (hasOwn(unlockedMap, LIST[i].id)) count++;
    }
    return count;
  }

  function getTotalXpEarned() {
    return totalXpEarned;
  }

  function arePrerequisitesMet(id) {
    var adv = getById(id);
    if (!adv) return false;
    var prereqs = getPrerequisites(id);
    for (var i = 0; i < prereqs.length; i++) {
      if (!isUnlocked(prereqs[i].id)) return false;
    }
    return true;
  }

  function isAvailable(id) {
    var adv = getById(id);
    if (!adv || isUnlocked(adv.id)) return false;
    return arePrerequisitesMet(adv.id);
  }

  function getAvailable() {
    var out = [];
    for (var i = 0; i < LIST.length; i++) {
      if (isAvailable(LIST[i].id)) out.push(LIST[i]);
    }
    return out;
  }

  function getToastHeader(frame) {
    if (frame === 'challenge') return 'Challenge Complete!';
    if (frame === 'goal') return 'Goal Reached!';
    return 'Advancement Made!';
  }

  function createToast(adv, ts) {
    return {
      id: adv.id,
      tab: adv.tab,
      title: adv.title,
      description: adv.description,
      desc: adv.desc,
      iconItem: adv.iconItem,
      iconId: adv.iconId,
      frame: adv.frame,
      challenge: adv.frame === 'challenge',
      xpReward: adv.xpReward,
      header: getToastHeader(adv.frame),
      timestamp: ts
    };
  }

  function grantXpForAdvancement(adv) {
    if (!adv || !adv.xpReward || adv.xpReward <= 0) return;
    totalXpEarned += adv.xpReward;
    if (typeof xpHandler === 'function') {
      try {
        xpHandler(adv.xpReward, adv);
      } catch (_) {}
      return;
    }
    try {
      var g = MC.gameInstance || MC.game;
      var player = (g && g.player) ? g.player : null;
      if (player) {
        if (typeof player.addXp === 'function') player.addXp(adv.xpReward);
        else if (typeof player.addXP === 'function') player.addXP(adv.xpReward, g && g.audio);
        else if (typeof player.xp === 'number') player.xp += adv.xpReward;
      }
    } catch (_) {}
  }

  function notifyListeners(adv, toast) {
    if (listeners.length === 0) return;
    var snapshot = listeners.slice();
    for (var i = 0; i < snapshot.length; i++) {
      try {
        snapshot[i](adv, toast);
      } catch (_) {}
    }
  }

  function persistIfEnabled() {
    if (!autoPersist) return;
    saveToStorage(currentWorldId);
  }

  function unlockSingle(adv, opts) {
    if (!adv || isUnlocked(adv.id)) return false;
    var ts = (opts && typeof opts.timestamp === 'number' && isFinite(opts.timestamp) && opts.timestamp > 0)
      ? Math.floor(opts.timestamp)
      : Date.now();
    unlockedMap[adv.id] = ts;

    var silent = !!(opts && opts.silent);
    if (!silent) {
      grantXpForAdvancement(adv);
      var toast = createToast(adv, ts);
      toastQueue.push(toast);
      playAdvancementChime(adv.frame);
      notifyListeners(adv, toast);
      scheduleStandaloneToastPump();
    }
    persistIfEnabled();
    if (advModalState.open) renderAdvancementsScreen();
    return true;
  }

  function unlock(id, opts) {
    var adv = getById(id);
    if (!adv || isUnlocked(adv.id)) return false;

    if (opts && opts.requireParent === true) {
      if (!arePrerequisitesMet(adv.id)) return false;
    }

    if (opts && opts.unlockParents === true) {
      var prereqs = getPrerequisites(adv.id);
      var parentOpts = {
        silent: !!(opts.silent || opts.silentParents),
        timestamp: opts.timestamp
      };
      for (var i = 0; i < prereqs.length; i++) {
        unlockSingle(prereqs[i], parentOpts);
      }
    }

    return unlockSingle(adv, opts);
  }

  function unlockWithPrerequisites(id, opts) {
    var adv = getById(id);
    if (!adv) return [];
    var newlyUnlocked = [];
    var prereqs = getPrerequisites(adv.id);
    var parentOpts = {
      silent: !!(opts && (opts.silent || opts.silentParents)),
      timestamp: opts && opts.timestamp
    };
    for (var i = 0; i < prereqs.length; i++) {
      if (unlockSingle(prereqs[i], parentOpts)) {
        newlyUnlocked.push(prereqs[i].id);
      }
    }
    if (unlockSingle(adv, opts)) {
      newlyUnlocked.push(adv.id);
    }
    return newlyUnlocked;
  }

  function revoke(id) {
    if (id === 'all') {
      var hadAny = Object.keys(unlockedMap).length > 0;
      reset();
      return hadAny;
    }
    if (typeof id !== 'string' || !hasOwn(unlockedMap, id)) return false;
    delete unlockedMap[id];
    for (var i = toastQueue.length - 1; i >= 0; i--) {
      if (toastQueue[i].id === id) toastQueue.splice(i, 1);
    }
    persistIfEnabled();
    if (advModalState.open) renderAdvancementsScreen();
    return true;
  }

  function grantAll(opts) {
    var silent = !!(opts && opts.silent);
    var newlyUnlocked = [];
    var highestFrame = 'task';
    for (var i = 0; i < LIST.length; i++) {
      var adv = LIST[i];
      if (!isUnlocked(adv.id)) {
        if (unlockSingle(adv, { silent: true })) {
          newlyUnlocked.push(adv.id);
          if (adv.frame === 'challenge') highestFrame = 'challenge';
          else if (adv.frame === 'goal' && highestFrame !== 'challenge') highestFrame = 'goal';
          if (!silent) {
            grantXpForAdvancement(adv);
            var toast = createToast(adv, unlockedMap[adv.id]);
            toastQueue.push(toast);
            notifyListeners(adv, toast);
          }
        }
      }
    }
    if (!silent && newlyUnlocked.length > 0) {
      playAdvancementChime(highestFrame);
      scheduleStandaloneToastPump();
    }
    persistIfEnabled();
    if (advModalState.open) renderAdvancementsScreen();
    return newlyUnlocked;
  }

  function reset() {
    unlockedMap = Object.create(null);
    eatenFoods = Object.create(null);
    totalXpEarned = 0;
    toastQueue.length = 0;
    if (advModalState.open) renderAdvancementsScreen();
  }

  // Scan an inventory (MC.Inventory or { slots, armor } or slots array) for item-based advancements
  function checkInventory(inventory) {
    if (!inventory) return [];
    var slots = Array.isArray(inventory) ? inventory : (Array.isArray(inventory.slots) ? inventory.slots : []);
    var armor = (!Array.isArray(inventory) && Array.isArray(inventory.armor)) ? inventory.armor : [];

    var owned = Object.create(null);
    var hasAnyItem = false;
    var i, s;

    for (i = 0; i < slots.length; i++) {
      s = slots[i];
      if (s && s.id > 0 && (s.count === undefined || s.count > 0)) {
        owned[s.id] = (owned[s.id] || 0) + (s.count || 1);
        hasAnyItem = true;
      }
    }
    for (i = 0; i < armor.length; i++) {
      s = armor[i];
      if (s && s.id > 0 && (s.count === undefined || s.count > 0)) {
        owned[s.id] = (owned[s.id] || 0) + (s.count || 1);
        hasAnyItem = true;
      }
    }

    var newly = [];
    function tryUnlock(id) {
      if (unlock(id)) newly.push(id);
    }

    if (hasAnyItem) tryUnlock('root');

    var ids = Object.keys(owned);
    var hasFullDiamond = !!(owned[150] && owned[151] && owned[152] && owned[153]);

    for (i = 0; i < ids.length; i++) {
      var id = Number(ids[i]);
      if (LOG_IDS[id]) tryUnlock('mine_wood');
      if (STONE_IDS[id]) tryUnlock('stone_age');
      if (id === 28) tryUnlock('craft_bench');
      if (ALL_PICKAXE_IDS[id]) tryUnlock('craft_pickaxe');
      if (UPGRADED_PICKAXE_IDS[id]) tryUnlock('upgrade_tools');
      if (id === 29) tryUnlock('craft_furnace');
      if (id === 102) tryUnlock('smelt_iron');
      if (id === 112) tryUnlock('iron_pickaxe');
      if (id === 141) tryUnlock('hot_stuff');
      if (id === 43) tryUnlock('obsidian');
      if (id === 104 || id === 26 || id === 243) tryUnlock('mine_diamond');
      if (ARMOR_IDS[id]) tryUnlock('equip_armor');
      if (DIAMOND_ARMOR_IDS[id]) tryUnlock('diamond_armor');
      if (id === 169) { tryUnlock('nether_root'); tryUnlock('get_blaze_rod'); }
      if (POTION_IDS[id]) { tryUnlock('nether_root'); tryUnlock('brew_potion'); }
      if (id === 211 || id === 249 || id === 351) { tryUnlock('nether_root'); tryUnlock('hidden_in_the_depths'); }
      if (id === 320) { tryUnlock('nether_root'); tryUnlock('kill_wither'); }
      if (id === 171) tryUnlock('follow_ender_eye');
      if (id === 73) { tryUnlock('end_root'); tryUnlock('dragon_egg'); }
      if (id === 322) { tryUnlock('end_root'); tryUnlock('equip_elytra'); }
      if (id === 88) tryUnlock('ender_storage');
      if (SCULK_IDS[id] || id === 350) { tryUnlock('adventure_root'); tryUnlock('sneak_100'); }
    }

    if (hasFullDiamond) {
      tryUnlock('diamond_armor');
      tryUnlock('hidden_in_the_depths');
      tryUnlock('cover_me_in_debris');
    }

    return newly;
  }

  function onEvent(eventName, payload) {
    if (typeof eventName !== 'string' || !eventName) return [];
    var ev = eventName.trim().toLowerCase();
    var newly = [];

    function tryUnlock(id) {
      if (unlock(id)) newly.push(id);
    }

    function mergeIds(arr) {
      for (var i = 0; i < arr.length; i++) {
        if (newly.indexOf(arr[i]) === -1) newly.push(arr[i]);
      }
    }

    var id = extractId(payload);

    switch (ev) {
      // Inventory change & obtain
      case 'inventory_changed':
        if (payload && (Array.isArray(payload) || Array.isArray(payload.slots) || payload.inventory)) {
          mergeIds(checkInventory(payload.inventory || payload));
        } else if (id > 0) {
          mergeIds(checkInventory([{ id: id, count: 1 }]));
        } else {
          tryUnlock('root');
        }
        break;

      case 'open_inventory':
      case 'inventory_open':
      case 'inventory':
      case 'root':
        tryUnlock('root');
        break;

      case 'pickup':
      case 'item_pickup':
      case 'obtain':
      case 'inventory_add':
        if (id > 0) mergeIds(checkInventory([{ id: id, count: 1 }]));
        break;

      // Block broken / mined
      case 'mine_wood':
      case 'chop_wood':
        tryUnlock('root');
        tryUnlock('mine_wood');
        break;

      case 'block_broken':
      case 'mine':
      case 'block_break':
      case 'break_block':
      case 'mine_block':
        if (LOG_IDS[id]) { tryUnlock('root'); tryUnlock('mine_wood'); }
        if (STONE_IDS[id]) { tryUnlock('root'); tryUnlock('stone_age'); }
        if (id === 43) tryUnlock('obsidian');
        if (id === 26 || id === 243 || id === 104) tryUnlock('mine_diamond');
        if (id === 73) { tryUnlock('end_root'); tryUnlock('dragon_egg'); }
        if (id === 76) { tryUnlock('nether_root'); tryUnlock('find_fortress'); }
        if (id === 211 || id === 249) { tryUnlock('nether_root'); tryUnlock('hidden_in_the_depths'); }
        if (SCULK_IDS[id]) {
          tryUnlock('adventure_root');
          tryUnlock('sneak_100');
          if (id === 189 || id === 253) tryUnlock('it_spreads');
        }
        break;

      // Block placed
      case 'block_placed':
      case 'place_block':
        if (id === 28) { tryUnlock('root'); tryUnlock('craft_bench'); }
        if (id === 29) tryUnlock('craft_furnace');
        if (id === 88) tryUnlock('ender_storage');
        if (CROP_IDS[id]) { tryUnlock('husbandry_root'); tryUnlock('seedy_place'); }
        if (SCULK_IDS[id]) { tryUnlock('adventure_root'); tryUnlock('sneak_100'); }
        if (payload && payload.summonedGolem) { tryUnlock('adventure_root'); tryUnlock('hired_help'); }
        break;

      // Crafting & Smelting
      case 'item_crafted':
      case 'craft':
      case 'item_craft':
        if (id > 0) tryUnlock('root');
        if (id === 28) tryUnlock('craft_bench');
        if (ALL_PICKAXE_IDS[id]) tryUnlock('craft_pickaxe');
        if (UPGRADED_PICKAXE_IDS[id]) tryUnlock('upgrade_tools');
        if (id === 112) tryUnlock('iron_pickaxe');
        if (id === 29) tryUnlock('craft_furnace');
        if (ARMOR_IDS[id]) tryUnlock('equip_armor');
        if (DIAMOND_ARMOR_IDS[id]) tryUnlock('diamond_armor');
        if (id === 88) tryUnlock('ender_storage');
        break;

      case 'craft_bench':
      case 'craft_table':
        tryUnlock('root');
        tryUnlock('craft_bench');
        break;

      case 'craft_pickaxe':
        tryUnlock('craft_pickaxe');
        if (UPGRADED_PICKAXE_IDS[id]) tryUnlock('upgrade_tools');
        if (id === 112) tryUnlock('iron_pickaxe');
        break;

      case 'upgrade_tools':
      case 'upgrade_pickaxe':
        tryUnlock('craft_pickaxe');
        tryUnlock('upgrade_tools');
        break;

      case 'craft_furnace':
        tryUnlock('craft_furnace');
        break;

      case 'smelt':
      case 'furnace_take':
      case 'furnace_smelt':
        if (id === 102) tryUnlock('smelt_iron');
        if (id === 351) { tryUnlock('nether_root'); tryUnlock('hidden_in_the_depths'); }
        break;

      case 'smelt_iron':
        tryUnlock('smelt_iron');
        break;

      case 'mine_diamond':
      case 'diamond':
        tryUnlock('mine_diamond');
        break;

      // Armor, Shield, Enchant, Anvil
      case 'equip':
      case 'equip_armor':
      case 'armor_equip':
        if (ev !== 'equip' || id === -1 || ARMOR_IDS[id]) {
          tryUnlock('equip_armor');
        }
        if (DIAMOND_ARMOR_IDS[id]) {
          tryUnlock('diamond_armor');
        }
        if (id === 322) {
          tryUnlock('end_root');
          tryUnlock('equip_elytra');
        }
        if (payload && payload.fullSet && (payload.tier === 'diamond' || payload.tier === 'netherite')) {
          tryUnlock('diamond_armor');
          tryUnlock('hidden_in_the_depths');
          tryUnlock('cover_me_in_debris');
        }
        break;

      case 'shield_blocked':
      case 'shield_block':
      case 'block_attack':
        tryUnlock('shield_block');
        break;

      case 'item_enchanted':
      case 'enchant':
      case 'enchant_item':
      case 'item_enchant':
        tryUnlock('enchant_item');
        break;

      case 'anvil':
      case 'anvil_use':
      case 'use_anvil':
        tryUnlock('anvil_use');
        break;

      // Dimensions & Structures
      case 'dimension_changed':
      case 'dimension':
      case 'change_dimension':
      case 'enter_dimension':
      case 'portal': {
        var dim = extractString(payload, ['dimension', 'to', 'name', 'target']);
        if (dim === 'nether' || dim === 'the_nether') {
          tryUnlock('enter_nether');
          tryUnlock('nether_root');
        }
        if (dim === 'end' || dim === 'the_end') {
          tryUnlock('enter_end');
          tryUnlock('end_root');
        }
        break;
      }

      case 'enter_nether':
      case 'nether_enter':
        tryUnlock('enter_nether');
        tryUnlock('nether_root');
        break;

      case 'enter_end':
      case 'end_enter':
        tryUnlock('enter_end');
        tryUnlock('end_root');
        break;

      case 'structure':
      case 'discover_structure':
      case 'enter_structure': {
        var structName = extractString(payload, ['structure', 'type', 'name']);
        if (structName === 'fortress' || structName === 'nether_fortress') {
          tryUnlock('nether_root');
          tryUnlock('find_fortress');
        } else if (structName === 'stronghold') {
          tryUnlock('follow_ender_eye');
        } else if (structName === 'deep_dark' || structName === 'ancient_city') {
          tryUnlock('adventure_root');
          tryUnlock('sneak_100');
        }
        break;
      }

      case 'find_fortress':
      case 'enter_fortress':
      case 'nether_fortress':
        tryUnlock('nether_root');
        tryUnlock('find_fortress');
        break;

      case 'get_blaze_rod':
      case 'blaze_rod':
        tryUnlock('nether_root');
        tryUnlock('get_blaze_rod');
        break;

      case 'brew':
      case 'brew_potion':
      case 'potion_brew':
      case 'brewing_complete':
        tryUnlock('nether_root');
        tryUnlock('brew_potion');
        break;

      case 'ancient_debris':
      case 'hidden_in_the_depths':
        tryUnlock('nether_root');
        tryUnlock('hidden_in_the_depths');
        break;

      case 'netherite_armor':
      case 'cover_me_in_debris':
        tryUnlock('nether_root');
        tryUnlock('hidden_in_the_depths');
        tryUnlock('cover_me_in_debris');
        break;

      case 'wither_summon':
      case 'summon_wither':
      case 'spawn_wither':
        tryUnlock('nether_root');
        tryUnlock('summon_wither');
        break;

      case 'kill_wither':
      case 'wither_kill':
      case 'wither_death':
        tryUnlock('nether_root');
        tryUnlock('summon_wither');
        tryUnlock('kill_wither');
        tryUnlock('adventure_root');
        tryUnlock('kill_mob');
        break;

      case 'return_to_sender':
        tryUnlock('nether_root');
        tryUnlock('return_to_sender');
        tryUnlock('adventure_root');
        tryUnlock('kill_mob');
        break;

      // The End
      case 'eye_throw':
      case 'throw_eye':
      case 'follow_ender_eye':
      case 'ender_eye':
      case 'find_stronghold':
        tryUnlock('follow_ender_eye');
        break;

      case 'kill_dragon':
      case 'dragon_kill':
      case 'ender_dragon_kill':
        tryUnlock('end_root');
        tryUnlock('kill_dragon');
        tryUnlock('adventure_root');
        tryUnlock('kill_mob');
        break;

      case 'dragon_egg':
      case 'get_dragon_egg':
        tryUnlock('end_root');
        tryUnlock('dragon_egg');
        break;

      case 'elytra_glide':
      case 'equip_elytra':
      case 'glide':
      case 'elytra':
        tryUnlock('end_root');
        tryUnlock('equip_elytra');
        break;

      // Combat & Adventure
      case 'mob_killed':
      case 'mob_kill':
      case 'kill':
      case 'entity_kill':
      case 'kill_mob':
      case 'monster_kill': {
        var mobType = extractString(payload, ['type', 'mob', 'mobType', 'entity', 'name']);
        if (mobType === 'wither') {
          tryUnlock('nether_root');
          tryUnlock('summon_wither');
          tryUnlock('kill_wither');
          tryUnlock('adventure_root');
          tryUnlock('kill_mob');
        } else if (mobType === 'ender_dragon' || mobType === 'dragon') {
          tryUnlock('end_root');
          tryUnlock('kill_dragon');
          tryUnlock('adventure_root');
          tryUnlock('kill_mob');
        } else if (mobType === 'warden') {
          tryUnlock('adventure_root');
          tryUnlock('kill_mob');
          tryUnlock('sneak_100');
          tryUnlock('it_spreads');
          tryUnlock('sound_of_silence');
        } else if (isHostileMob(mobType, payload)) {
          tryUnlock('adventure_root');
          tryUnlock('kill_mob');
        } else if (!mobType && (ev === 'kill_mob' || ev === 'monster_kill')) {
          tryUnlock('adventure_root');
          tryUnlock('kill_mob');
        }

        if (mobType === 'ghast' && payload && typeof payload === 'object') {
          if (payload.deflectedFireball || payload.byFireball || payload.reflected || payload.weapon === 'fireball' || payload.source === 'fireball') {
            tryUnlock('nether_root');
            tryUnlock('return_to_sender');
          }
        }
        if ((mobType === 'blaze' || mobType === 'wither_skeleton')) {
          tryUnlock('nether_root');
          tryUnlock('find_fortress');
        }
        if (payload && typeof payload === 'object') {
          if (payload.weapon === 'bow' || payload.source === 'bow' || payload.projectile === 'arrow' || payload.byBow === true) {
            tryUnlock('adventure_root');
            tryUnlock('shoot_bow');
          }
          if (payload.nearSculk === true || payload.sculkCatalyst === true) {
            tryUnlock('adventure_root');
            tryUnlock('sneak_100');
            tryUnlock('it_spreads');
          }
        }
        break;
      }

      case 'shoot_bow':
      case 'bow_shoot':
      case 'bow_hit':
      case 'arrow_hit':
      case 'arrow_shoot':
        tryUnlock('adventure_root');
        tryUnlock('shoot_bow');
        break;

      case 'villager_traded':
      case 'trade':
      case 'trade_villager':
      case 'villager_trade':
        tryUnlock('adventure_root');
        tryUnlock('trade_villager');
        break;

      case 'hired_help':
      case 'golem_summoned':
      case 'summon_golem':
      case 'iron_golem_summoned':
        tryUnlock('adventure_root');
        tryUnlock('hired_help');
        break;

      case 'sneak_100':
      case 'sculk_detected':
      case 'enter_deep_dark':
      case 'deep_dark':
        tryUnlock('adventure_root');
        tryUnlock('sneak_100');
        break;

      case 'it_spreads':
      case 'sculk_spread':
        tryUnlock('adventure_root');
        tryUnlock('sneak_100');
        tryUnlock('it_spreads');
        break;

      case 'sound_of_silence':
      case 'kill_warden':
      case 'warden_killed':
        tryUnlock('adventure_root');
        tryUnlock('kill_mob');
        tryUnlock('sneak_100');
        tryUnlock('it_spreads');
        tryUnlock('sound_of_silence');
        break;

      case 'blueprint_pasted':
      case 'paste_blueprint':
      case 'blueprint':
        tryUnlock('adventure_root');
        tryUnlock('master_builder');
        break;

      case 'multiplayer_joined':
      case 'multiplayer_hosted':
      case 'join_multiplayer':
      case 'host_multiplayer':
      case 'multiplayer':
        tryUnlock('adventure_root');
        tryUnlock('social_butterfly');
        break;

      case 'minecart_ride':
      case 'ride_minecart':
      case 'on_a_rail':
        tryUnlock('adventure_root');
        tryUnlock('ride_minecart');
        break;

      case 'jukebox_play':
      case 'play_jukebox':
      case 'jukebox':
      case 'play_disc':
        tryUnlock('adventure_root');
        tryUnlock('play_jukebox');
        break;

      // Husbandry
      case 'animal_tamed':
      case 'tame_wolf':
      case 'wolf_tame':
      case 'tame':
        tryUnlock('husbandry_root');
        tryUnlock('tame_wolf');
        break;

      case 'animal_bred':
      case 'breed':
      case 'breed_animal':
      case 'animal_breed':
        tryUnlock('husbandry_root');
        tryUnlock('breed_animal');
        break;

      case 'crop_planted':
      case 'plant_crop':
      case 'plant_seed':
      case 'seedy_place':
        tryUnlock('husbandry_root');
        tryUnlock('seedy_place');
        break;

      case 'fish_caught':
      case 'fish_catch':
      case 'catch_fish':
      case 'fishing_catch':
      case 'fish':
        tryUnlock('husbandry_root');
        tryUnlock('catch_fish');
        break;

      case 'food_eaten':
      case 'eat':
      case 'eat_food': {
        tryUnlock('husbandry_root');
        if (id > 0 && isFoodItem(id)) {
          eatenFoods[id] = true;
          persistIfEnabled();
        } else if (typeof payload === 'string' && payload.trim()) {
          eatenFoods[payload.trim().toLowerCase()] = true;
          persistIfEnabled();
        }
        var uniqueCount = Object.keys(eatenFoods).length;
        if (uniqueCount >= BALANCED_DIET_TARGET || (payload && payload.allFoods === true)) {
          tryUnlock('balanced_diet');
        }
        break;
      }

      default:
        if (hasOwn(BY_ID, ev)) {
          tryUnlock(ev);
        }
        break;
    }

    return newly;
  }

  function getTabProgress(tabId) {
    var norm = normalizeTabId(tabId);
    var list = getByTab(norm);
    var count = 0;
    for (var i = 0; i < list.length; i++) {
      if (isUnlocked(list[i].id)) count++;
    }
    return {
      tab: norm,
      unlocked: count,
      total: list.length
    };
  }

  function getProgress() {
    var byId = {};
    var byTab = {};
    var count = 0;
    var i, adv;

    for (i = 0; i < TAB_IDS.length; i++) {
      byTab[TAB_IDS[i]] = { unlocked: 0, total: BY_TAB[TAB_IDS[i]].length };
    }

    for (i = 0; i < LIST.length; i++) {
      adv = LIST[i];
      if (hasOwn(unlockedMap, adv.id)) {
        byId[adv.id] = unlockedMap[adv.id];
        count++;
        if (byTab[adv.tab]) byTab[adv.tab].unlocked++;
      }
    }

    return {
      unlocked: count,
      total: LIST.length,
      percent: LIST.length > 0 ? Math.round((count / LIST.length) * 100) : 0,
      totalXpEarned: totalXpEarned,
      eatenFoodsCount: Object.keys(eatenFoods).length,
      byId: byId,
      byTab: byTab
    };
  }

  function popToast() {
    return toastQueue.length > 0 ? toastQueue.shift() : null;
  }

  function peekToast() {
    return toastQueue.length > 0 ? toastQueue[0] : null;
  }

  function getPendingToastCount() {
    return toastQueue.length;
  }

  function onUnlock(callback) {
    if (typeof callback !== 'function') {
      return function () {};
    }
    if (listeners.indexOf(callback) === -1) {
      listeners.push(callback);
    }
    return function unsubscribe() {
      var idx = listeners.indexOf(callback);
      if (idx !== -1) listeners.splice(idx, 1);
    };
  }

  function serialize() {
    var unlocked = {};
    for (var i = 0; i < LIST.length; i++) {
      var id = LIST[i].id;
      if (hasOwn(unlockedMap, id)) {
        unlocked[id] = unlockedMap[id];
      }
    }
    return {
      version: 2,
      worldId: currentWorldId,
      unlocked: unlocked,
      totalXpEarned: totalXpEarned,
      stats: {
        eatenFoods: Object.keys(eatenFoods)
      }
    };
  }

  function deserialize(data) {
    reset();
    if (!data) return getProgress();

    var now = Date.now();
    var i, id, ts, source;

    if (Array.isArray(data)) {
      for (i = 0; i < data.length; i++) {
        id = data[i];
        if (typeof id === 'string' && hasOwn(BY_ID, id)) {
          unlockedMap[id] = now;
        }
      }
      return getProgress();
    }

    if (typeof data !== 'object') return getProgress();

    if (typeof data.worldId === 'string' && data.worldId.trim()) {
      currentWorldId = data.worldId.trim();
    }

    source = data.unlocked !== undefined ? data.unlocked : data.byId;
    if (Array.isArray(source)) {
      for (i = 0; i < source.length; i++) {
        id = source[i];
        if (typeof id === 'string' && hasOwn(BY_ID, id)) {
          unlockedMap[id] = now;
        }
      }
    } else if (source && typeof source === 'object') {
      var keys = Object.keys(source);
      for (i = 0; i < keys.length; i++) {
        id = keys[i];
        if (!hasOwn(BY_ID, id)) continue;
        ts = source[id];
        if (typeof ts === 'number' && isFinite(ts) && ts > 0) {
          unlockedMap[id] = Math.floor(ts);
        } else if (ts) {
          unlockedMap[id] = now;
        }
      }
    }

    if (data.stats && Array.isArray(data.stats.eatenFoods)) {
      for (i = 0; i < data.stats.eatenFoods.length; i++) {
        eatenFoods[String(data.stats.eatenFoods[i])] = true;
      }
    }

    if (typeof data.totalXpEarned === 'number' && isFinite(data.totalXpEarned) && data.totalXpEarned >= 0) {
      totalXpEarned = Math.floor(data.totalXpEarned);
    } else {
      var recomputed = 0;
      for (i = 0; i < LIST.length; i++) {
        if (hasOwn(unlockedMap, LIST[i].id)) recomputed += LIST[i].xpReward;
      }
      totalXpEarned = recomputed;
    }

    if (advModalState.open) renderAdvancementsScreen();
    return getProgress();
  }

  function storageKeyFor(worldId) {
    return STORAGE_PREFIX + String(worldId || currentWorldId || 'default');
  }

  function saveToStorage(worldId) {
    if (typeof localStorage === 'undefined' || !localStorage) return false;
    try {
      var key = storageKeyFor(worldId);
      localStorage.setItem(key, JSON.stringify(serialize()));
      return true;
    } catch (_) {
      return false;
    }
  }

  function loadFromStorage(worldId) {
    if (worldId) currentWorldId = String(worldId);
    if (typeof localStorage === 'undefined' || !localStorage) return getProgress();
    try {
      var raw = localStorage.getItem(storageKeyFor(currentWorldId));
      if (!raw) {
        reset();
        return getProgress();
      }
      return deserialize(JSON.parse(raw));
    } catch (_) {
      return getProgress();
    }
  }

  function setWorldId(worldId, loadExisting) {
    currentWorldId = String(worldId || 'default');
    if (loadExisting) return loadFromStorage(currentWorldId);
    return currentWorldId;
  }

  function setXpHandler(fn) {
    xpHandler = typeof fn === 'function' ? fn : null;
  }

  function configure(opts) {
    if (!opts || typeof opts !== 'object') return;
    if (typeof opts.onGrantXp === 'function' || opts.onGrantXp === null) xpHandler = opts.onGrantXp;
    if (typeof opts.autoPersist === 'boolean') autoPersist = opts.autoPersist;
    if (typeof opts.worldId === 'string' && opts.worldId) currentWorldId = opts.worldId;
    if (typeof opts.standaloneToasts === 'boolean') {
      standaloneToastsEnabled = opts.standaloneToasts;
      if (!standaloneToastsEnabled) {
        if (toastPumpTimer) {
          clearInterval(toastPumpTimer);
          toastPumpTimer = null;
        }
        activeDomToasts.length = 0;
        if (toastHostEl && toastHostEl.parentNode) {
          toastHostEl.innerHTML = '';
        }
      }
    }
  }

  // =========================================================================
  // Authentic Minecraft Top-Right Slide-In Toast Renderer (DOM)
  // =========================================================================
  var standaloneToastsEnabled = true;
  var toastHostEl = null;
  var activeDomToasts = [];
  var toastPumpTimer = null;
  var TOAST_DURATION_MS = 4500;
  var MAX_VISIBLE_TOASTS = 3;

  function getToastHost() {
    if (typeof document === 'undefined' || !document.body) return null;
    ensureStyles();
    if (!toastHostEl || !toastHostEl.parentNode) {
      toastHostEl = document.getElementById('mc-adv-toast-host');
      if (!toastHostEl) {
        toastHostEl = document.createElement('div');
        toastHostEl.id = 'mc-adv-toast-host';
        toastHostEl.className = 'mc-adv-toast-host';
        document.body.appendChild(toastHostEl);
      }
    }
    return toastHostEl;
  }

  function showDomToast(toast) {
    var host = getToastHost();
    if (!host || !toast) return null;
    var el = document.createElement('div');
    el.className = 'mc-adv-toast frame-' + (toast.frame || 'task');
    el.innerHTML =
      '<div class="mc-adv-toast-icon">' + renderItemIconHtml(toast.iconItem || toast.iconId || 1, 28) + '</div>' +
      '<div class="mc-adv-toast-body">' +
        '<div class="mc-adv-toast-header">' + escapeHtml(toast.header || getToastHeader(toast.frame)) + '</div>' +
        '<div class="mc-adv-toast-title">' + escapeHtml(toast.title || toast.id) + '</div>' +
      '</div>';
    host.appendChild(el);
    var entry = { el: el, toast: toast, elapsedMs: 0, leaving: false };
    activeDomToasts.push(entry);

    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(function () { el.classList.add('visible'); });
    } else {
      el.classList.add('visible');
    }
    return entry;
  }

  function tickToasts(dtSeconds) {
    if (typeof document === 'undefined') return;
    var dtMs = (typeof dtSeconds === 'number' && isFinite(dtSeconds) && dtSeconds > 0)
      ? Math.min(dtSeconds * 1000, 250)
      : 16;

    while (activeDomToasts.length < MAX_VISIBLE_TOASTS && toastQueue.length > 0) {
      var next = toastQueue.shift();
      if (next) showDomToast(next);
    }

    for (var i = activeDomToasts.length - 1; i >= 0; i--) {
      var t = activeDomToasts[i];
      t.elapsedMs += dtMs;
      if (!t.leaving && t.elapsedMs >= TOAST_DURATION_MS - 300) {
        t.leaving = true;
        t.el.classList.remove('visible');
        t.el.classList.add('leaving');
      }
      if (t.elapsedMs >= TOAST_DURATION_MS) {
        if (t.el.parentNode) t.el.parentNode.removeChild(t.el);
        activeDomToasts.splice(i, 1);
      }
    }
  }

  function scheduleStandaloneToastPump() {
    if (!standaloneToastsEnabled || typeof document === 'undefined' || typeof setInterval === 'undefined') return;
    // Host UI owns #adv-toast-container when mounted; yield to prevent duplicate toast rendering
    var legacyContainerNow = document.getElementById('adv-toast-container');
    var gNow = MC.gameInstance || MC.game;
    if (legacyContainerNow && gNow && gNow.ui) return;
    if (toastPumpTimer) return;
    var lastTime = Date.now();
    toastPumpTimer = setInterval(function () {
      var now = Date.now();
      var dt = (now - lastTime) / 1000;
      lastTime = now;
      var legacyContainer = document.getElementById('adv-toast-container');
      var g = MC.gameInstance || MC.game;
      if (legacyContainer && g && g.ui) {
        clearInterval(toastPumpTimer);
        toastPumpTimer = null;
        return;
      }
      tickToasts(dt);
      if (activeDomToasts.length === 0 && toastQueue.length === 0) {
        clearInterval(toastPumpTimer);
        toastPumpTimer = null;
      }
    }, 50);
  }

  // =========================================================================
  // Authentic Minecraft Advancements Screen (L key, open / close / toggle)
  // =========================================================================
  var GRID_CELL_X = 76;
  var GRID_CELL_Y = 66;
  var GRID_PAD_X = 36;
  var GRID_PAD_Y = 32;
  var NODE_SIZE = 48;

  var advModalState = {
    open: false,
    tab: 'story',
    panX: 0,
    panY: 0,
    dragging: false,
    dragStartX: 0,
    dragStartY: 0,
    panStartX: 0,
    panStartY: 0,
    rootEl: null,
    tabsEl: null,
    titleEl: null,
    statsEl: null,
    viewportEl: null,
    canvasEl: null
  };

  function applyViewportPan() {
    if (!advModalState.canvasEl) return;
    advModalState.canvasEl.style.transform = 'translate(' + Math.round(advModalState.panX) + 'px,' + Math.round(advModalState.panY) + 'px)';
  }

  function buildAdvancementsModalDom() {
    if (typeof document === 'undefined' || !document.body) return null;
    ensureStyles();
    if (advModalState.rootEl && advModalState.rootEl.parentNode) return advModalState.rootEl;

    var root = document.createElement('div');
    root.id = 'mc-adv-modal';
    root.className = 'mc-adv-root';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-label', 'Advancements');

    var shell = document.createElement('div');
    shell.className = 'mc-adv-shell';

    var tabsEl = document.createElement('div');
    tabsEl.className = 'mc-adv-tabs';

    var win = document.createElement('div');
    win.className = 'mc-adv-window';

    var header = document.createElement('div');
    header.className = 'mc-adv-header';

    var titleEl = document.createElement('div');
    titleEl.className = 'mc-adv-title';

    var statsEl = document.createElement('div');
    statsEl.className = 'mc-adv-stats';

    var closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'mc-adv-close';
    closeBtn.textContent = 'X';
    closeBtn.title = 'Close (Esc / L)';
    closeBtn.addEventListener('click', function () {
      playUiClick();
      closeAdvancements();
    });

    header.appendChild(titleEl);
    header.appendChild(statsEl);
    header.appendChild(closeBtn);

    var viewport = document.createElement('div');
    viewport.className = 'mc-adv-viewport';

    var canvas = document.createElement('div');
    canvas.className = 'mc-adv-canvas';
    viewport.appendChild(canvas);

    var footer = document.createElement('div');
    footer.className = 'mc-adv-footer';
    footer.innerHTML = '<span>Drag or scroll to pan advancement tree</span><span>Press L or Esc to close</span>';

    win.appendChild(header);
    win.appendChild(viewport);
    win.appendChild(footer);

    shell.appendChild(tabsEl);
    shell.appendChild(win);
    root.appendChild(shell);

    root.addEventListener('mousedown', function (e) {
      if (e.target === root) {
        playUiClick();
        closeAdvancements();
      }
    });

    viewport.addEventListener('mousedown', function (e) {
      if (e.button !== 0) return;
      advModalState.dragging = true;
      advModalState.dragStartX = e.clientX;
      advModalState.dragStartY = e.clientY;
      advModalState.panStartX = advModalState.panX;
      advModalState.panStartY = advModalState.panY;
      viewport.classList.add('dragging');
    });

    if (typeof window !== 'undefined') {
      window.addEventListener('mousemove', function (e) {
        if (!advModalState.dragging) return;
        advModalState.panX = advModalState.panStartX + (e.clientX - advModalState.dragStartX);
        advModalState.panY = advModalState.panStartY + (e.clientY - advModalState.dragStartY);
        applyViewportPan();
      });
      window.addEventListener('mouseup', function () {
        if (!advModalState.dragging) return;
        advModalState.dragging = false;
        if (advModalState.viewportEl) advModalState.viewportEl.classList.remove('dragging');
      });
    }

    viewport.addEventListener('wheel', function (e) {
      e.preventDefault();
      advModalState.panX -= (e.deltaX || 0) * 0.6;
      advModalState.panY -= (e.deltaY || 0) * 0.6;
      applyViewportPan();
    }, { passive: false });

    document.body.appendChild(root);

    advModalState.rootEl = root;
    advModalState.tabsEl = tabsEl;
    advModalState.titleEl = titleEl;
    advModalState.statsEl = statsEl;
    advModalState.viewportEl = viewport;
    advModalState.canvasEl = canvas;
    return root;
  }

  function makeLineEl(x, y, w, h, unlocked) {
    var d = document.createElement('div');
    d.className = 'mc-adv-line' + (unlocked ? ' unlocked' : '');
    d.style.left = Math.round(x) + 'px';
    d.style.top = Math.round(y) + 'px';
    d.style.width = Math.max(4, Math.round(w)) + 'px';
    d.style.height = Math.max(4, Math.round(h)) + 'px';
    return d;
  }

  function renderAdvancementsScreen() {
    if (typeof document === 'undefined') return;
    if (!advModalState.rootEl) buildAdvancementsModalDom();
    if (!advModalState.rootEl) return;

    var tabId = normalizeTabId(advModalState.tab);
    var prog = getProgress();

    // Render notched tabs
    advModalState.tabsEl.innerHTML = '';
    for (var t = 0; t < TABS.length; t++) {
      (function (tabDef) {
        var tp = getTabProgress(tabDef.id);
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'mc-adv-tab' + (tabDef.id === tabId ? ' active' : '');
        btn.innerHTML =
          renderItemIconHtml(tabDef.iconItem, 18) +
          '<span>' + escapeHtml(tabDef.title) + '</span>' +
          '<span class="mc-adv-tab-count">(' + tp.unlocked + '/' + tp.total + ')</span>';
        btn.addEventListener('click', function () {
          playUiClick();
          advModalState.tab = tabDef.id;
          advModalState.panX = 0;
          advModalState.panY = 0;
          renderAdvancementsScreen();
        });
        advModalState.tabsEl.appendChild(btn);
      })(TABS[t]);
    }

    var activeTabDef = TABS[0];
    for (var ti = 0; ti < TABS.length; ti++) {
      if (TABS[ti].id === tabId) { activeTabDef = TABS[ti]; break; }
    }

    advModalState.titleEl.textContent = 'Advancements — ' + activeTabDef.title;
    advModalState.statsEl.textContent = prog.unlocked + ' / ' + prog.total + ' (' + prog.percent + '%) · ' + totalXpEarned + ' XP';

    advModalState.viewportEl.className = 'mc-adv-viewport tab-' + tabId;
    var canvas = advModalState.canvasEl;
    canvas.innerHTML = '';

    var items = getByTab(tabId);
    var maxX = 0, maxY = 0;
    var i, adv;
    for (i = 0; i < items.length; i++) {
      if (items[i].x > maxX) maxX = items[i].x;
      if (items[i].y > maxY) maxY = items[i].y;
    }

    var canvasW = (maxX + 1) * GRID_CELL_X + GRID_PAD_X * 2 + NODE_SIZE;
    var canvasH = (maxY + 1) * GRID_CELL_Y + GRID_PAD_Y * 2 + NODE_SIZE;
    canvas.style.width = canvasW + 'px';
    canvas.style.height = canvasH + 'px';

    var linesLayer = document.createElement('div');
    linesLayer.className = 'mc-adv-lines';
    canvas.appendChild(linesLayer);

    function nodeCenter(a) {
      return {
        x: GRID_PAD_X + a.x * GRID_CELL_X + NODE_SIZE / 2,
        y: GRID_PAD_Y + a.y * GRID_CELL_Y + NODE_SIZE / 2
      };
    }

    // Draw orthogonal pixel tree lines (parent -> child)
    for (i = 0; i < items.length; i++) {
      adv = items[i];
      if (!adv.parent) continue;
      var parent = getById(adv.parent);
      if (!parent || parent.tab !== tabId) continue;
      var p = nodeCenter(parent);
      var c = nodeCenter(adv);
      var lineUnlocked = isUnlocked(adv.id);
      var midX = Math.round((p.x + c.x) / 2);

      // Horizontal from parent to midX
      var h1Left = Math.min(p.x, midX);
      linesLayer.appendChild(makeLineEl(h1Left, p.y - 2, Math.abs(midX - p.x) + 2, 4, lineUnlocked));
      // Vertical from parent.y to child.y at midX
      if (p.y !== c.y) {
        var vTop = Math.min(p.y, c.y);
        linesLayer.appendChild(makeLineEl(midX - 2, vTop, 4, Math.abs(c.y - p.y) + 2, lineUnlocked));
      }
      // Horizontal from midX to child
      var h2Left = Math.min(midX, c.x);
      linesLayer.appendChild(makeLineEl(h2Left, c.y - 2, Math.abs(c.x - midX) + 2, 4, lineUnlocked));
    }

    // Draw advancement frame nodes
    for (i = 0; i < items.length; i++) {
      (function (a) {
        var unlocked = isUnlocked(a.id);
        var node = document.createElement('div');
        node.className = 'mc-adv-node frame-' + a.frame + (unlocked ? ' unlocked' : ' locked');
        node.style.left = (GRID_PAD_X + a.x * GRID_CELL_X) + 'px';
        node.style.top = (GRID_PAD_Y + a.y * GRID_CELL_Y) + 'px';
        node.setAttribute('data-adv-id', a.id);
        node.innerHTML = renderItemIconHtml(a.iconItem, 32);

        function buildTooltipHtml() {
          var parentObj = a.parent ? getById(a.parent) : null;
          var statusHtml = unlocked
            ? '<span class="mc-px-tt-done">Completed</span>'
            : ('<span class="mc-px-tt-locked">' + (parentObj ? ('Requires: ' + escapeHtml(parentObj.title)) : 'Locked') + '</span>');
          return (
            '<div class="mc-px-tt-title ' + a.frame + '">' + escapeHtml(a.title) + '</div>' +
            '<div class="mc-px-tt-desc">' + escapeHtml(a.description) + '</div>' +
            '<div class="mc-px-tt-meta">' + statusHtml + '<span class="mc-px-tt-xp">+' + a.xpReward + ' XP</span></div>'
          );
        }

        node.addEventListener('mouseenter', function (e) {
          showTooltip(buildTooltipHtml(), e.clientX, e.clientY);
        });
        node.addEventListener('mousemove', function (e) {
          positionTooltip(e.clientX, e.clientY);
        });
        node.addEventListener('mouseleave', hideTooltip);

        canvas.appendChild(node);
      })(items[i]);
    }

    applyViewportPan();
  }

  function openAdvancements(tabId) {
    if (tabId) advModalState.tab = normalizeTabId(tabId);
    advModalState.open = true;
    advModalState.panX = 0;
    advModalState.panY = 0;
    if (typeof document !== 'undefined') {
      buildAdvancementsModalDom();
      renderAdvancementsScreen();
      if (advModalState.rootEl) advModalState.rootEl.classList.add('open');
    }
    return true;
  }

  function closeAdvancements() {
    advModalState.open = false;
    advModalState.dragging = false;
    hideTooltip();
    if (advModalState.rootEl) {
      advModalState.rootEl.classList.remove('open');
    }
    return false;
  }

  function toggleAdvancements(tabId) {
    return advModalState.open ? closeAdvancements() : openAdvancements(tabId);
  }

  function isAdvancementsOpen() {
    return !!advModalState.open;
  }

  var keyboardBound = false;
  function bindKeyboard() {
    if (keyboardBound || typeof window === 'undefined' || typeof document === 'undefined') return;
    keyboardBound = true;
    window.addEventListener('keydown', function (e) {
      if (e.defaultPrevented) return;
      // When full Game engine (main.js) is active, main.js owns L / Escape routing & pointer lock
      if (MC && MC.gameInstance) return;
      var tag = e.target && e.target.tagName ? e.target.tagName.toUpperCase() : '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target && e.target.isContentEditable)) return;

      if (e.key === 'Escape' && advModalState.open) {
        e.preventDefault();
        closeAdvancements();
        return;
      }
      if ((e.key === 'l' || e.key === 'L') && !e.ctrlKey && !e.metaKey && !e.altKey) {
        // Avoid double-opening if host ui.js already opened its own #advancements-modal
        var hostModal = document.getElementById('advancements-modal');
        if (hostModal && !hostModal.classList.contains('hidden')) return;
        e.preventDefault();
        toggleAdvancements();
      }
    });
  }

  // =========================================================================
  // SYSTEM 2: MC.RecipeBook (Interactive Crafting Recipe Book)
  // =========================================================================
  var RB_CATEGORIES = Object.freeze([
    Object.freeze({ id: 'all',          label: 'All',            iconItem: 28  }),
    Object.freeze({ id: 'tools_combat', label: 'Tools & Combat', iconItem: 124 }),
    Object.freeze({ id: 'building',     label: 'Building',       iconItem: 34  }),
    Object.freeze({ id: 'redstone',     label: 'Redstone',       iconItem: 105 }),
    Object.freeze({ id: 'misc',         label: 'Misc',           iconItem: 135 })
  ]);

  var REDSTONE_RECIPE_IDS = {
    66: 1, 67: 1, 68: 1, 69: 1, 70: 1, 71: 1, 72: 1,
    82: 1, 83: 1, 84: 1, 85: 1, 87: 1, 89: 1, 90: 1,
    105: 1, 107: 1, 108: 1, 126: 1, 127: 1, 128: 1, 129: 1, 164: 1,
    35: 1, 321: 1
  };

  var TOOLS_COMBAT_IDS = {
    110: 1, 111: 1, 112: 1, 113: 1,
    114: 1, 115: 1, 116: 1, 117: 1,
    118: 1, 119: 1, 120: 1, 121: 1,
    122: 1, 123: 1, 124: 1, 125: 1, 182: 1,
    183: 1, 184: 1, 185: 1, 186: 1,
    136: 1, 137: 1, 138: 1, 139: 1, 187: 1,
    142: 1, 143: 1, 144: 1, 145: 1,
    146: 1, 147: 1, 148: 1, 149: 1,
    150: 1, 151: 1, 152: 1, 153: 1,
    322: 1, 327: 1
  };

  function categorizeRecipe(recipe) {
    if (!recipe || !recipe.result) return 'misc';
    var resId = recipe.result.id;
    if (REDSTONE_RECIPE_IDS[resId]) return 'redstone';
    if (TOOLS_COMBAT_IDS[resId]) return 'tools_combat';

    var info = getItemInfoSafe(resId);
    if (info) {
      if (info.toolType || (info.armorSlot >= 0 && info.armorSlot <= 3) || info.elytra) {
        return 'tools_combat';
      }
      if (info.isBlock) {
        return 'building';
      }
    }
    return 'misc';
  }

  function trimRecipePattern(pattern) {
    if (!Array.isArray(pattern) || pattern.length === 0) return null;
    var rows = pattern.length;
    var maxCols = 0;
    var r, c, line;
    for (r = 0; r < rows; r++) {
      if (pattern[r].length > maxCols) maxCols = pattern[r].length;
    }
    var minR = rows, maxR = -1, minC = maxCols, maxC = -1;
    for (r = 0; r < rows; r++) {
      line = pattern[r];
      for (c = 0; c < line.length; c++) {
        if (line[c] !== ' ') {
          if (r < minR) minR = r;
          if (r > maxR) maxR = r;
          if (c < minC) minC = c;
          if (c > maxC) maxC = c;
        }
      }
    }
    if (maxR < minR) return null;
    var trimmed = [];
    for (r = minR; r <= maxR; r++) {
      var s = '';
      line = pattern[r];
      for (c = minC; c <= maxC; c++) {
        s += (c < line.length ? line[c] : ' ');
      }
      trimmed.push(s);
    }
    return {
      rows: trimmed,
      width: maxC - minC + 1,
      height: maxR - minR + 1
    };
  }

  function getRecipeReqsList(recipe) {
    var reqs = [];
    if (!recipe) return reqs;
    if (Array.isArray(recipe.pattern) && recipe.pattern.length > 0) {
      var key = recipe.key || {};
      for (var r = 0; r < recipe.pattern.length; r++) {
        var line = recipe.pattern[r];
        for (var c = 0; c < line.length; c++) {
          var ch = line[c];
          if (ch !== ' ' && key[ch] !== undefined) {
            reqs.push(key[ch]);
          }
        }
      }
    } else if (Array.isArray(recipe.ingredients)) {
      for (var i = 0; i < recipe.ingredients.length; i++) {
        reqs.push(recipe.ingredients[i]);
      }
    }
    return reqs;
  }

  function fitsGrid(recipe, gridSize) {
    if (!recipe || !recipe.result) return false;
    var size = gridSize === 3 ? 3 : 2;
    if (size < 3 && recipe.needsTable) return false;
    if (Array.isArray(recipe.pattern) && recipe.pattern.length > 0) {
      var trimmed = trimRecipePattern(recipe.pattern);
      if (!trimmed) return false;
      return trimmed.width <= size && trimmed.height <= size;
    }
    if (Array.isArray(recipe.ingredients) && recipe.ingredients.length > 0) {
      return recipe.ingredients.length <= size * size;
    }
    return false;
  }

  function buildPoolCounts(inventory, existingGrid, gridSize) {
    var pool = Object.create(null);
    var slots = Array.isArray(inventory)
      ? inventory
      : (inventory && Array.isArray(inventory.slots) ? inventory.slots : []);
    var i, s;
    for (i = 0; i < slots.length; i++) {
      s = slots[i];
      if (s && s.id > 0 && s.count > 0) {
        pool[s.id] = (pool[s.id] || 0) + s.count;
      }
    }
    if (Array.isArray(existingGrid)) {
      var limit = gridSize ? Math.min(existingGrid.length, gridSize * gridSize) : existingGrid.length;
      for (i = 0; i < limit; i++) {
        s = existingGrid[i];
        if (s && s.id > 0 && s.count > 0) {
          pool[s.id] = (pool[s.id] || 0) + s.count;
        }
      }
    }
    return pool;
  }

  function allocateFromPool(reqs, pool) {
    var order = [];
    for (var i = 0; i < reqs.length; i++) {
      order.push({ idx: i, req: reqs[i], choices: Array.isArray(reqs[i]) ? reqs[i].length : 1 });
    }
    order.sort(function (a, b) { return a.choices - b.choices; });

    var chosen = new Array(reqs.length);
    function solve(step) {
      if (step === order.length) return true;
      var entry = order[step];
      var req = entry.req;
      if (Array.isArray(req)) {
        for (var j = 0; j < req.length; j++) {
          var cid = req[j];
          if ((pool[cid] || 0) > 0) {
            pool[cid]--;
            chosen[entry.idx] = cid;
            if (solve(step + 1)) return true;
            pool[cid]++;
          }
        }
        return false;
      }
      if ((pool[req] || 0) > 0) {
        pool[req]--;
        chosen[entry.idx] = req;
        if (solve(step + 1)) return true;
        pool[req]++;
      }
      return false;
    }

    return solve(0) ? chosen : null;
  }

  function canCraftRecipe(recipe, inventory, gridSize, existingGrid) {
    if (!fitsGrid(recipe, gridSize)) return false;
    var reqs = getRecipeReqsList(recipe);
    if (reqs.length === 0) return false;
    var pool = buildPoolCounts(inventory, existingGrid, gridSize);
    return allocateFromPool(reqs, pool) !== null;
  }

  function getMaxStackForItem(id) {
    var info = getItemInfoSafe(id);
    if (info && typeof info.maxStack === 'number' && info.maxStack > 0) return info.maxStack;
    if (info && typeof info.durability === 'number' && info.durability > 0) return 1;
    return 64;
  }

  function getMaxCrafts(recipe, inventory, gridSize, existingGrid) {
    if (!fitsGrid(recipe, gridSize)) return 0;
    var reqs = getRecipeReqsList(recipe);
    if (reqs.length === 0) return 0;
    var pool = buildPoolCounts(inventory, existingGrid, gridSize);
    var first = allocateFromPool(reqs, pool);
    if (!first) return 0;

    // Limit by smallest maxStack of chosen ingredients (so grid cells never exceed stack size)
    var maxCap = 64;
    for (var i = 0; i < first.length; i++) {
      var ms = getMaxStackForItem(first[i]);
      if (ms < maxCap) maxCap = ms;
    }

    var crafts = 1;
    while (crafts < maxCap) {
      // Repeat allocation using the same concrete ids per slot so grid stacks stay homogeneous
      var ok = true;
      for (var j = 0; j < first.length; j++) {
        var cid = first[j];
        if ((pool[cid] || 0) > 0) {
          pool[cid]--;
        } else {
          // rollback partial step
          for (var r = 0; r < j; r++) pool[first[r]]++;
          ok = false;
          break;
        }
      }
      if (!ok) break;
      crafts++;
    }
    return crafts;
  }

  function summarizeIngredients(recipe, inventory, existingGrid, gridSize) {
    var reqs = getRecipeReqsList(recipe);
    var pool = buildPoolCounts(inventory, existingGrid, gridSize);
    var groups = [];
    var byKey = Object.create(null);

    for (var i = 0; i < reqs.length; i++) {
      var req = reqs[i];
      var key = Array.isArray(req) ? ('any:' + req.join(',')) : ('id:' + req);
      if (!byKey[key]) {
        var label;
        if (Array.isArray(req)) {
          label = getItemNameSafe(req[0]) + (req.length > 1 ? ' (any)' : '');
        } else {
          label = getItemNameSafe(req);
        }
        var avail = 0;
        if (Array.isArray(req)) {
          for (var k = 0; k < req.length; k++) avail += (pool[req[k]] || 0);
        } else {
          avail = pool[req] || 0;
        }
        byKey[key] = { req: req, label: label, needed: 0, available: avail };
        groups.push(byKey[key]);
      }
      byKey[key].needed++;
    }
    return groups;
  }

  function getAllRecipes() {
    var raw = Array.isArray(MC.RECIPES) ? MC.RECIPES : [];
    var out = [];
    var seenIds = Object.create(null);
    for (var i = 0; i < raw.length; i++) {
      var rec = raw[i];
      if (!rec || !rec.result || !rec.result.id) continue;
      if (typeof rec.id === 'string' && rec.id.slice(-7) === '_mirror') {
        var baseId = rec.id.slice(0, -7);
        if (seenIds[baseId]) continue;
      }
      if (rec.id) seenIds[rec.id] = true;
      var trimmed = Array.isArray(rec.pattern) ? trimRecipePattern(rec.pattern) : null;
      out.push({
        id: rec.id || ('recipe_' + i),
        recipe: rec,
        resultId: rec.result.id,
        resultCount: rec.result.count || 1,
        name: getItemNameSafe(rec.result.id),
        category: categorizeRecipe(rec),
        needsTable: !!rec.needsTable,
        width: trimmed ? trimmed.width : 1,
        height: trimmed ? trimmed.height : 1
      });
    }
    return out;
  }

  function findRecipeById(recipeOrId) {
    if (!recipeOrId) return null;
    if (typeof recipeOrId === 'object' && recipeOrId.result) return recipeOrId;
    var idStr = String(recipeOrId);
    var all = MC.RECIPES || [];
    for (var i = 0; i < all.length; i++) {
      if (all[i] && all[i].id === idStr) return all[i];
    }
    return null;
  }

  function getRecipes(opts) {
    var o = opts || {};
    var gridSize = o.gridSize === 3 ? 3 : 2;
    var category = (typeof o.category === 'string' && o.category) ? o.category.toLowerCase() : 'all';
    var search = (typeof o.search === 'string') ? o.search.trim().toLowerCase() : '';
    var craftableOnly = !!o.craftableOnly;
    var inv = o.inventory || null;
    var grid = Array.isArray(o.existingGrid) ? o.existingGrid : null;

    var all = getAllRecipes();
    var list = [];
    for (var i = 0; i < all.length; i++) {
      var entry = all[i];
      if (!fitsGrid(entry.recipe, gridSize)) continue;
      if (category !== 'all' && entry.category !== category) continue;
      if (search && entry.name.toLowerCase().indexOf(search) === -1 && entry.id.toLowerCase().indexOf(search) === -1) {
        continue;
      }
      var craftable = inv ? canCraftRecipe(entry.recipe, inv, gridSize, grid) : false;
      if (craftableOnly && !craftable) continue;

      list.push({
        id: entry.id,
        recipe: entry.recipe,
        resultId: entry.resultId,
        resultCount: entry.resultCount,
        name: entry.name,
        category: entry.category,
        needsTable: entry.needsTable,
        craftable: craftable,
        maxCrafts: craftable ? getMaxCrafts(entry.recipe, inv, gridSize, grid) : 0,
        ingredients: summarizeIngredients(entry.recipe, inv, grid, gridSize)
      });
    }

    list.sort(function (a, b) {
      if (a.craftable !== b.craftable) return a.craftable ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    return list;
  }

  function cloneSlotSimple(s) {
    if (!s || !s.id || s.count <= 0) return null;
    var c = { id: s.id, count: s.count };
    if (s.durability !== undefined) c.durability = s.durability;
    if (s.enchants) c.enchants = Object.assign({}, s.enchants);
    if (s.customName) c.customName = s.customName;
    return c;
  }

  function addItemToInventorySlots(inventory, slotObj) {
    if (!slotObj || !slotObj.id || slotObj.count <= 0) return 0;
    if (typeof inventory.addItem === 'function') {
      return inventory.addItem(slotObj.id, slotObj.count, slotObj.durability, slotObj.enchants, slotObj.customName);
    }
    var slots = Array.isArray(inventory) ? inventory : inventory.slots;
    if (!Array.isArray(slots)) return slotObj.count;
    var maxStack = getMaxStackForItem(slotObj.id);
    var rem = slotObj.count;
    var i;
    if (maxStack > 1 && !slotObj.enchants && !slotObj.customName) {
      for (i = 0; i < slots.length && rem > 0; i++) {
        if (slots[i] && slots[i].id === slotObj.id && slots[i].count < maxStack && !slots[i].enchants && !slots[i].customName) {
          var add = Math.min(rem, maxStack - slots[i].count);
          slots[i].count += add;
          rem -= add;
        }
      }
    }
    for (i = 0; i < slots.length && rem > 0; i++) {
      if (!slots[i]) {
        var put = Math.min(rem, maxStack);
        var created = cloneSlotSimple(slotObj);
        created.count = put;
        slots[i] = created;
        rem -= put;
      }
    }
    return rem;
  }

  function removeItemFromInventorySlots(inventory, itemId, count) {
    if (typeof inventory.removeItem === 'function') {
      return inventory.removeItem(itemId, count);
    }
    var slots = Array.isArray(inventory) ? inventory : inventory.slots;
    if (!Array.isArray(slots)) return 0;
    var removed = 0;
    for (var i = 0; i < slots.length && removed < count; i++) {
      var s = slots[i];
      if (s && s.id === itemId && s.count > 0) {
        var take = Math.min(count - removed, s.count);
        s.count -= take;
        removed += take;
        if (s.count <= 0) slots[i] = null;
      }
    }
    return removed;
  }

  function simulateReturnToInventory(inventory, craftGrid, cellCount) {
    var srcSlots = Array.isArray(inventory) ? inventory : (inventory && Array.isArray(inventory.slots) ? inventory.slots : []);
    var temp = new Array(srcSlots.length);
    var i;
    for (i = 0; i < srcSlots.length; i++) temp[i] = cloneSlotSimple(srcSlots[i]);
    for (i = 0; i < cellCount; i++) {
      var cell = craftGrid[i];
      if (cell && cell.id > 0 && cell.count > 0) {
        var leftover = addItemToInventorySlots(temp, cell);
        if (leftover > 0) return false;
      }
    }
    return true;
  }

  /**
   * One-click auto-fill: returns existing grid items to inventory cleanly,
   * pulls exact ingredients into the 2x2 or 3x3 crafting grid (1x on normal click,
   * max craftable stack on Shift-click), and recalculates crafting output.
   */
  function fillGrid(recipeOrId, inventory, craftGrid, gridSize, options) {
    var opts = options || {};
    var recipe = findRecipeById(recipeOrId);
    var size = gridSize === 3 ? 3 : 2;
    var cellCount = size * size;

    if (!recipe || !inventory || !Array.isArray(craftGrid)) {
      return { ok: false, reason: 'invalid_arguments', filledCount: 0, output: null };
    }
    if (!fitsGrid(recipe, size)) {
      return { ok: false, reason: 'grid_too_small', filledCount: 0, output: null };
    }
    if (!canCraftRecipe(recipe, inventory, size, craftGrid)) {
      return { ok: false, reason: 'missing_ingredients', filledCount: 0, output: null };
    }
    if (!simulateReturnToInventory(inventory, craftGrid, cellCount)) {
      return { ok: false, reason: 'inventory_full', filledCount: 0, output: null };
    }

    // 1. Cleanly return all existing items in active grid to inventory
    var returnedItems = [];
    var i;
    for (i = 0; i < cellCount; i++) {
      if (craftGrid[i] && craftGrid[i].id > 0 && craftGrid[i].count > 0) {
        returnedItems.push(cloneSlotSimple(craftGrid[i]));
        addItemToInventorySlots(inventory, craftGrid[i]);
        craftGrid[i] = null;
      }
    }

    // 2. Plan exact cell placements
    var placements = []; // [{ cellIndex, req }]
    if (Array.isArray(recipe.pattern) && recipe.pattern.length > 0) {
      var trimmed = trimRecipePattern(recipe.pattern);
      var key = recipe.key || {};
      for (var r = 0; r < trimmed.rows.length; r++) {
        var rowStr = trimmed.rows[r];
        for (var c = 0; c < rowStr.length; c++) {
          var ch = rowStr[c];
          if (ch !== ' ' && key[ch] !== undefined) {
            placements.push({ cellIndex: r * size + c, req: key[ch] });
          }
        }
      }
    } else if (Array.isArray(recipe.ingredients)) {
      for (i = 0; i < recipe.ingredients.length; i++) {
        placements.push({ cellIndex: i, req: recipe.ingredients[i] });
      }
    }

    var reqList = placements.map(function (p) { return p.req; });
    var pool = buildPoolCounts(inventory, null, size);
    var chosenIds = allocateFromPool(reqList, pool);
    if (!chosenIds) {
      return { ok: false, reason: 'missing_ingredients', filledCount: 0, output: null };
    }

    // 3. Determine multiplier (1x normal click, max stack on shift-click)
    var fillMult = 1;
    if (opts.shift === true) {
      var maxCap = 64;
      for (i = 0; i < chosenIds.length; i++) {
        var ms = getMaxStackForItem(chosenIds[i]);
        if (ms < maxCap) maxCap = ms;
      }
      while (fillMult < maxCap) {
        var canMore = true;
        for (i = 0; i < chosenIds.length; i++) {
          if ((pool[chosenIds[i]] || 0) > 0) {
            pool[chosenIds[i]]--;
          } else {
            for (var b = 0; b < i; b++) pool[chosenIds[b]]++;
            canMore = false;
            break;
          }
        }
        if (!canMore) break;
        fillMult++;
      }
    }

    // 4. Remove from inventory & place into craftGrid
    for (i = 0; i < placements.length; i++) {
      var targetId = chosenIds[i];
      var cellIdx = placements[i].cellIndex;
      removeItemFromInventorySlots(inventory, targetId, fillMult);
      craftGrid[cellIdx] = (MC.Inventory && typeof MC.Inventory.makeSlot === 'function')
        ? MC.Inventory.makeSlot(targetId, fillMult)
        : { id: targetId, count: fillMult };
    }

    if (inventory && typeof inventory === 'object' && 'dirty' in inventory) {
      inventory.dirty = true;
    }

    // 5. Recompute crafting output via MC.Crafting
    var matched = (MC.Crafting && typeof MC.Crafting.matchRecipe === 'function')
      ? MC.Crafting.matchRecipe(craftGrid.slice(0, cellCount), size)
      : recipe;

    var output = (matched && matched.result)
      ? { id: matched.result.id, count: matched.result.count || 1 }
      : { id: recipe.result.id, count: recipe.result.count || 1 };

    var result = {
      ok: true,
      recipe: matched || recipe,
      filledCount: fillMult,
      output: output,
      returnedItems: returnedItems
    };

    if (typeof opts.onUpdate === 'function') {
      try { opts.onUpdate(result); } catch (_) {}
    }
    return result;
  }

  // =========================================================================
  // Authentic Minecraft Recipe Book DOM UI
  // =========================================================================
  var rbState = {
    open: false,
    category: 'all',
    search: '',
    craftableOnly: false,
    context: null,
    wrapEl: null,
    tabsEl: null,
    searchEl: null,
    craftableBtnEl: null,
    catLabelEl: null,
    gridEl: null,
    toggleButtons: []
  };

  function buildRecipeBookDom() {
    if (typeof document === 'undefined') return null;
    ensureStyles();
    if (rbState.wrapEl) return rbState.wrapEl;

    var wrap = document.createElement('div');
    wrap.className = 'mc-rb-wrap';
    wrap.id = 'mc-recipe-book';

    var tabsEl = document.createElement('div');
    tabsEl.className = 'mc-rb-tabs';

    var panel = document.createElement('div');
    panel.className = 'mc-rb-panel';

    var topbar = document.createElement('div');
    topbar.className = 'mc-rb-topbar';

    var searchEl = document.createElement('input');
    searchEl.type = 'text';
    searchEl.className = 'mc-rb-search';
    searchEl.placeholder = 'Search...';
    searchEl.setAttribute('aria-label', 'Search recipes');
    searchEl.addEventListener('input', function () {
      rbState.search = searchEl.value || '';
      renderRecipeBookPanel();
    });
    searchEl.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        if (searchEl.value) {
          e.preventDefault();
          e.stopPropagation();
          searchEl.value = '';
          rbState.search = '';
          renderRecipeBookPanel();
        } else {
          searchEl.blur();
        }
        return;
      }
      e.stopPropagation();
    });

    var craftBtn = document.createElement('button');
    craftBtn.type = 'button';
    craftBtn.className = 'mc-rb-craftable-btn';
    craftBtn.title = 'Toggle Showing Craftable Only';
    craftBtn.addEventListener('click', function () {
      playUiClick();
      rbState.craftableOnly = !rbState.craftableOnly;
      renderRecipeBookPanel();
    });

    topbar.appendChild(searchEl);
    topbar.appendChild(craftBtn);

    var catLabel = document.createElement('div');
    catLabel.className = 'mc-rb-cat-label';

    var grid = document.createElement('div');
    grid.className = 'mc-rb-grid';

    var hint = document.createElement('div');
    hint.className = 'mc-rb-hint';
    hint.textContent = 'Click to fill · Shift+Click for max stack';

    panel.appendChild(topbar);
    panel.appendChild(catLabel);
    panel.appendChild(grid);
    panel.appendChild(hint);

    wrap.appendChild(tabsEl);
    wrap.appendChild(panel);

    rbState.wrapEl = wrap;
    rbState.tabsEl = tabsEl;
    rbState.searchEl = searchEl;
    rbState.craftableBtnEl = craftBtn;
    rbState.catLabelEl = catLabel;
    rbState.gridEl = grid;
    return wrap;
  }

  function renderRecipeBookPanel() {
    if (typeof document === 'undefined' || !rbState.wrapEl) return;

    var ctx = rbState.context || {};
    var rawGridSize = typeof ctx.getGridSize === 'function' ? ctx.getGridSize() : ctx.gridSize;
    var gridSize = rawGridSize === 3 ? 3 : 2;
    var inv = typeof ctx.getInventory === 'function' ? ctx.getInventory() : ctx.inventory;
    var craftGrid = typeof ctx.getCraftGrid === 'function' ? ctx.getCraftGrid() : ctx.craftGrid;

    // Render left category tabs
    rbState.tabsEl.innerHTML = '';
    for (var t = 0; t < RB_CATEGORIES.length; t++) {
      (function (cat) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'mc-rb-tab' + (rbState.category === cat.id ? ' active' : '');
        btn.title = cat.label;
        btn.innerHTML = renderItemIconHtml(cat.iconItem, 22);
        btn.addEventListener('click', function () {
          playUiClick();
          rbState.category = cat.id;
          renderRecipeBookPanel();
        });
        rbState.tabsEl.appendChild(btn);
      })(RB_CATEGORIES[t]);
    }

    // Craftable toggle button label
    rbState.craftableBtnEl.className = 'mc-rb-craftable-btn' + (rbState.craftableOnly ? ' on' : '');
    rbState.craftableBtnEl.textContent = rbState.craftableOnly ? 'Showing Craftable' : 'Showing All';

    if (rbState.searchEl && rbState.searchEl.value !== rbState.search) {
      rbState.searchEl.value = rbState.search;
    }

    var entries = getRecipes({
      inventory: inv,
      gridSize: gridSize,
      existingGrid: craftGrid,
      category: rbState.category,
      search: rbState.search,
      craftableOnly: rbState.craftableOnly
    });

    var activeCatLabel = 'All';
    for (var c = 0; c < RB_CATEGORIES.length; c++) {
      if (RB_CATEGORIES[c].id === rbState.category) { activeCatLabel = RB_CATEGORIES[c].label; break; }
    }
    rbState.catLabelEl.innerHTML =
      '<span>' + escapeHtml(activeCatLabel) + ' (' + gridSize + 'x' + gridSize + ')</span>' +
      '<span>' + entries.length + ' recipes</span>';

    var gridEl = rbState.gridEl;
    gridEl.innerHTML = '';

    if (entries.length === 0) {
      gridEl.innerHTML = '<div class="mc-rb-empty">No matching recipes</div>';
      return;
    }

    for (var i = 0; i < entries.length; i++) {
      (function (entry) {
        var slotBtn = document.createElement('button');
        slotBtn.type = 'button';
        slotBtn.className = 'mc-rb-slot' + (entry.craftable ? '' : ' uncraftable');
        slotBtn.setAttribute('data-recipe-id', entry.id);
        slotBtn.innerHTML =
          renderItemIconHtml(entry.resultId, 28) +
          (entry.resultCount > 1 ? '<span class="mc-rb-slot-count">' + entry.resultCount + '</span>' : '');

        function buildRecipeTooltip() {
          var rows = '';
          for (var k = 0; k < entry.ingredients.length; k++) {
            var ing = entry.ingredients[k];
            var enough = ing.available >= ing.needed;
            rows += '<div class="' + (enough ? 'mc-px-tt-ing-ok' : 'mc-px-tt-ing-miss') + '">' +
              (enough ? '+ ' : 'x ') + escapeHtml(ing.label) + ' (' + ing.available + '/' + ing.needed + ')' +
              '</div>';
          }
          return (
            '<div class="mc-px-tt-title recipe">' + escapeHtml(entry.name) + (entry.resultCount > 1 ? ' x' + entry.resultCount : '') + '</div>' +
            rows +
            '<div class="mc-px-tt-meta">' +
              (entry.craftable
                ? '<span class="mc-px-tt-done">Click to fill (Max: ' + entry.maxCrafts + ')</span>'
                : '<span class="mc-px-tt-locked">Missing ingredients</span>') +
            '</div>'
          );
        }

        slotBtn.addEventListener('mouseenter', function (e) {
          showTooltip(buildRecipeTooltip(), e.clientX, e.clientY);
        });
        slotBtn.addEventListener('mousemove', function (e) {
          positionTooltip(e.clientX, e.clientY);
        });
        slotBtn.addEventListener('mouseleave', hideTooltip);

        slotBtn.addEventListener('click', function (e) {
          playUiClick();
          if (!inv || !craftGrid) return;
          var res = fillGrid(entry.recipe, inv, craftGrid, gridSize, {
            shift: !!e.shiftKey,
            onUpdate: ctx.onGridChanged
          });
          if (res.ok) {
            renderRecipeBookPanel();
          }
        });

        gridEl.appendChild(slotBtn);
      })(entries[i]);
    }
  }

  function syncToggleButtons() {
    for (var i = 0; i < rbState.toggleButtons.length; i++) {
      rbState.toggleButtons[i].classList.toggle('active', rbState.open);
    }
  }

  function createToggleButton(context) {
    if (typeof document === 'undefined') return null;
    ensureStyles();
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mc-rb-toggle-btn' + (rbState.open ? ' active' : '');
    btn.title = 'Recipe Book';
    btn.setAttribute('aria-label', 'Toggle Recipe Book');
    btn.innerHTML = '<span class="mc-rb-book-icon"></span>';
    btn.addEventListener('click', function () {
      playUiClick();
      toggleRecipeBook(rbState.context || context);
    });
    rbState.toggleButtons.push(btn);
    return btn;
  }

  function mountRecipeBook(containerEl, context) {
    if (context) rbState.context = context;
    if (typeof document === 'undefined' || !containerEl) return null;
    var el = buildRecipeBookDom();
    if (el && el.parentNode !== containerEl) {
      containerEl.appendChild(el);
    }
    el.style.display = rbState.open ? 'flex' : 'none';
    if (rbState.open) renderRecipeBookPanel();
    return el;
  }

  function openRecipeBook(context) {
    if (context) rbState.context = context;
    rbState.open = true;
    if (typeof document !== 'undefined') {
      var el = buildRecipeBookDom();
      if (el) {
        if (rbState.context && rbState.context.containerEl && el.parentNode !== rbState.context.containerEl) {
          rbState.context.containerEl.appendChild(el);
        } else if (!el.parentNode && document.body) {
          el.style.position = 'fixed';
          el.style.left = '16px';
          el.style.top = '50%';
          el.style.transform = 'translateY(-50%)';
          el.style.zIndex = '9300';
          document.body.appendChild(el);
        }
        el.style.display = 'flex';
        renderRecipeBookPanel();
      }
    }
    syncToggleButtons();
    return true;
  }

  function closeRecipeBook() {
    rbState.open = false;
    hideTooltip();
    if (rbState.wrapEl) rbState.wrapEl.style.display = 'none';
    syncToggleButtons();
    return false;
  }

  function toggleRecipeBook(context) {
    return rbState.open ? closeRecipeBook() : openRecipeBook(context);
  }

  function refreshRecipeBook(context) {
    if (context) rbState.context = context;
    if (rbState.open) renderRecipeBookPanel();
  }

  // Bind L hotkey automatically in browser environments
  bindKeyboard();

  // =========================================================================
  // Exports
  // =========================================================================
  var Advancements = {
    TABS: TABS,
    LIST: LIST,
    STORAGE_PREFIX: STORAGE_PREFIX,
    reset: reset,
    unlock: unlock,
    unlockWithPrerequisites: unlockWithPrerequisites,
    revoke: revoke,
    grantAll: grantAll,
    onEvent: onEvent,
    emit: onEvent,
    checkInventory: checkInventory,
    isUnlocked: isUnlocked,
    getUnlockedCount: getUnlockedCount,
    getTotalXpEarned: getTotalXpEarned,
    arePrerequisitesMet: arePrerequisitesMet,
    isAvailable: isAvailable,
    getAvailable: getAvailable,
    getById: getById,
    getByTab: getByTab,
    getParent: getParent,
    getChildren: getChildren,
    getPrerequisites: getPrerequisites,
    getTabProgress: getTabProgress,
    getProgress: getProgress,
    popToast: popToast,
    peekToast: peekToast,
    getPendingToastCount: getPendingToastCount,
    tickToasts: tickToasts,
    onUnlock: onUnlock,
    setXpHandler: setXpHandler,
    setWorldId: setWorldId,
    configure: configure,
    serialize: serialize,
    deserialize: deserialize,
    exportState: serialize,
    importState: deserialize,
    saveToStorage: saveToStorage,
    loadFromStorage: loadFromStorage,
    open: openAdvancements,
    close: closeAdvancements,
    toggle: toggleAdvancements,
    isOpen: isAdvancementsOpen,
    render: renderAdvancementsScreen,
    bindKeyboard: bindKeyboard
  };

  var RecipeBook = {
    CATEGORIES: RB_CATEGORIES,
    categorizeRecipe: categorizeRecipe,
    fitsGrid: fitsGrid,
    canCraft: canCraftRecipe,
    getMaxCrafts: getMaxCrafts,
    getAllRecipes: getAllRecipes,
    getRecipes: getRecipes,
    filterRecipes: getRecipes,
    summarizeIngredients: summarizeIngredients,
    fillGrid: fillGrid,
    createToggleButton: createToggleButton,
    mount: mountRecipeBook,
    open: openRecipeBook,
    close: closeRecipeBook,
    toggle: toggleRecipeBook,
    isOpen: function () { return !!rbState.open; },
    refresh: refreshRecipeBook,
    setCategory: function (cat) {
      rbState.category = String(cat || 'all').toLowerCase();
      if (rbState.open) renderRecipeBookPanel();
    },
    setSearch: function (q) {
      rbState.search = String(q || '');
      if (rbState.open) renderRecipeBookPanel();
    },
    setCraftableOnly: function (flag) {
      rbState.craftableOnly = !!flag;
      if (rbState.open) renderRecipeBookPanel();
    },
    getState: function () {
      return {
        open: rbState.open,
        category: rbState.category,
        search: rbState.search,
        craftableOnly: rbState.craftableOnly
      };
    }
  };

  MC.Advancements = Advancements;
  MC.RecipeBook = RecipeBook;
})(typeof window !== 'undefined' ? (window.MC = window.MC || {}) : (globalThis.MC = globalThis.MC || {}));
