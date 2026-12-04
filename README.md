# OpenVoxel v3 (Open Minecraft)

**[Play Live in Your Browser](https://open-minecraft.space.fast/)** — `https://open-minecraft.space.fast/`

> **Note:** Built as an experiment pushing **Gemini 4 Neon** to engineer a full-featured, zero-dependency browser voxel sandbox.

A zero-dependency, open-source browser voxel sandbox inspired by Minecraft. Built with pure JavaScript, WebGL2, Web Audio, and native browser APIs, and bundled into a single standalone HTML file (`dist/index.html` / `index.html`) that runs offline straight from disk with zero npm packages, CDNs, or external assets.

## Features

- **19 Biomes Across 3 Dimensions & World Structures** — **14 Overworld biomes** (Ocean, Beach, Plains, Forest, Birch Forest, Taiga, Desert, Mountains, River, Jungle, Swamp with Witch Huts, Savanna, Badlands/Mesa, and Cherry Grove), **4 Nether biomes** (Nether Wastes, Crimson Forest, Warped Forest, Soul Sand Valley), and **The End**. Explore naturally generated Plains Villages, Desert Pyramids, Underground Dungeons, **Nether Fortresses** (with Nether Wart gardens & Blaze pads), and **Strongholds** (with Libraries & End Portal Rooms).
- **The Nether, The End & Boss Battles** — Light a `4×5+` Obsidian frame with **Flint & Steel** to enter The Nether, or throw homing **Eyes of Ender** to locate a Stronghold and activate the End Portal. Battle both the **Ender Dragon** (End Crystals + Dragon Egg trophy) and the **Wither** (summoned via a Soul Sand + 3 Wither Skeleton Skull T-pattern, 300 HP, Wither Armor phase, and Nether Star drop).
- **WebGL2 Voxel Engine & Box-UV 3D Models** — Chunked 16×128×16 greedy-meshed geometry across 3 passes (solid, cutout, translucent), smooth vertex AO with light tie-breaking, dual sky + block lighting (0–15), biome grass/foliage tinting, block metadata & directional 3D models (Stairs, Slabs, Doors, Trapdoors, Fences, Beds, Lanterns, Campfires, Signs, auto-connecting Glass Panes & Iron Bars, Sloped/Curved Rails, Pistons, Repeaters, Anvil, Brewing Stand, Enchanting Table, Ender Chest, Jukebox, Note Block), **148 blocks**, **128 items**, **204 procedural 16×16 textures** (256-layer `TEXTURE_2D_ARRAY`), **48-layer 64×64 entity/player skin atlas**, first-person held item/hand rendering, and **`F5` / `V` third-person camera** with 4 selectable player skins (Steve, Alex, Knight, Explorer).
- **26 Articulated 3D Mobs, Companions & Travel** — Pig, Cow, Sheep, Chicken, tameable Wolf, Horse, Rabbit, Squid, trading Villager, Iron Golem, Zombie, Baby Zombie, Chicken Jockey, Skeleton, Spider, Creeper, Enderman, Slime, Witch, Ghast, Zombified Piglin, Blaze, Magma Cube, Wither Skeleton, Ender Dragon, and Wither. Includes melee + critical hits, Bow & Arrows, Shield blocking, **Fishing Rod** with bobber & loot table, **Oak Boats**, **Minecarts**, **Elytra** gliding with Firework Rocket boost, and **Name Tags**.
- **Enchanting, Anvil, Brewing & Status Effects** — Full **Enchanting Table** (scaled by surrounding Bookshelves), **Anvil** (material repair, enchanted book merging/level-up, custom renaming), **Brewing Stand** (Blaze Powder fuel, 10s brew cycle, Potions & Milk Bucket cure), and active **Status Effects** (Speed, Strength, Regeneration, Fire Resistance, Night Vision, Invisibility, Absorption, Wither) with HUD timers and visual shader states.
- **Redstone Mechanisms, Rails & Music** — Redstone Dust, Redstone Torches, Levers, Stone Buttons, Pressure Plates, Redstone Lamps, **Pistons & Sticky Pistons** (12-block push/pull with Obsidian immunity), **Redstone Repeaters** (1–4 tick delay & signal refresh), **Rails & Powered Rails**, **Note Blocks** (25 pitches + under-block instruments), and **Jukeboxes** with playable procedural **Music Discs**.
- **Advancements, Creative Catalog & Storage** — **30 Advancements** across 5 tabs (Story, Nether, The End, Adventure, Husbandry) with top-right slide-in toast notifications (`L`), searchable 7-tab **Creative Mode Inventory**, 36-slot Survival inventory + 4 armor slots, 2×2 / 3×3 crafting (**167 recipes** + Recipe Book), Furnaces, Chests, persistent **Ender Chests**, 4-slot cooking **Campfires**, and editable **Signs**.
- **Zero-Dependency Multiplayer** — Built-in multiplayer with no external servers:
  - **Mode 1 — Local Multi-Tab Room (`BroadcastChannel`)**: Host or join a room instantly across browser tabs on the same origin.
  - **Mode 2 — Serverless P2P WebRTC (`RTCPeerConnection` + `RTCDataChannel`)**: Connect directly over LAN/direct ICE using compact copy/paste `OV2:` Offer/Answer handshake codes (`iceServers: []`, strictly zero external URLs).
  - Syncs 20 Hz smoothed 3D player avatars, floating nametags, live block edits, and chat across peers.
- **Spatial Procedural Web Audio** — Zero audio files; synthesized footsteps, mining/placement, combat/crit hits, 26-mob vocalizations, 3D spatial panning/attenuation, cave reverb, underwater lowpass filtering, Note Block instruments, Music Disc playback, ambient music, and independent SFX/Music volume controls.
- **Multi-World Save v4 Persistence** — Create, load, delete, export, and import worlds as JSON via IndexedDB (`open-minecraft-db`) with automatic `localStorage` and in-memory fallback. Preserves Overworld, Nether, and End edits, block metadata, Ender Chest, Advancements, Signs, Armor, XP, and spawn points while remaining backwards-compatible with v1–v3 worlds.

## How to Play

Play instantly online at **[https://open-minecraft.space.fast/](https://open-minecraft.space.fast/)**, or run offline with no build step or local server required:

1. Open `index.html` (or `dist/index.html`) directly in any modern browser (Chrome, Edge, Firefox, Safari).
2. Choose **Create World** (name, optional seed, Survival or Creative mode) or load an existing world.
3. Click the viewport to lock the mouse cursor and start playing.

## How to Rebuild & Test

Requires Node.js 18+ with zero external dependencies:

```bash
node build.mjs
node tests/run_tests.mjs
```

`build.mjs`:
1. Syntax-checks all 18 `src/*.js` modules with `node --check`.
2. Validates there are no stray `</script>` tags, no external HTTP/CDN URLs, no external `<link>` tags, and no external `src=` attributes.
3. Inlines all 18 modules in exact load order into `src/shell.html`.
4. Writes the standalone single-file bundle to `dist/index.html` (and prints per-module and total line/byte stats).

`tests/run_tests.mjs` runs **32 automated tests across 17 suites** covering Registry, Noise, WorldGen, Dual-Channel Lighting, World & 3-Pass Mesher, Inventory/Crafting/Furnace/Chest, Player, Entities, Storage, Armor/XP/Bow, Interactive Blocks/Buckets/Portals, Structures/Nether/Custom Mesher, Anvil/Brewing/Status Effects, Advancements, Pistons/Repeaters/Rails/Minecarts/Music, Wither/Stronghold/Fortress/19 Biomes, and Save v4 + Multiplayer.

## Architecture (`src/`)

All modules share the global `window.MC` namespace via plain browser IIFEs and are bundled in the exact order below:

| # | Module | Responsibility |
|---|--------|----------------|
| 1 | `src/registry.js` | 148 block IDs (`MC.BLOCKS`), 128 item IDs (`MC.ITEMS`), 204 texture IDs (`MC.TEX`), 19 biomes, 167 crafting recipes, smelting/fuel/brewing tables, and `MC.Registry.isBlock`. |
| 2 | `src/noise.js` | Seeded PRNG and 2D/3D simplex/value/FBM noise utilities. |
| 3 | `src/worldgen.js` | 19-biome terrain across Overworld, Nether, and End; caves, ores, trees, flora, Villages, Desert Pyramids, Dungeons, Nether Fortresses, and Strongholds. |
| 4 | `src/lighting.js` | Dual 4-bit sky light and block light BFS flood-fill and cross-chunk incremental relighting. |
| 5 | `src/world.js` | Chunk storage/streaming, `chunk.meta` block metadata, fluid ticks, Redstone/Pistons/Repeaters/Rails, Brewing/Campfire/Jukebox/Note Block/Sign block entities, Wither summon detection, and Stronghold locator. |
| 6 | `src/mesher.js` | Per-chunk 3-pass greedy mesh builder with face culling, biome tinting, smooth AO + light tie-breaking, and custom 3D block geometry. |
| 7 | `src/textures.js` | Procedural 16×16 pixel-art `TEXTURE_2D_ARRAY` generator (256-layer atlas), 48-layer 64×64 entity/player skin atlas, and 32×32 UI item/block icons. |
| 8 | `src/models.js` | Dedicated 3D box-UV articulated rigs for all 26 mobs, player skins & armor, boats, minecarts, elytra, bobber, projectiles, and inventory paperdoll. |
| 9 | `src/renderer.js` | WebGL2 renderer: chunk VAOs, sky dome, clouds, water/lava shaders, status-effect visual states, custom selection/crack overlays, 3D entity/avatar batching, floating nametags, particles, and held item/hand viewmodel. |
| 10 | `src/audio.js` | Spatial procedural Web Audio engine with 3D panning, cave reverb, underwater lowpass, 26-mob SFX, Note Block instruments, Music Discs, and ambient music. |
| 11 | `src/inventory.js` | 36-slot inventory, 4 armor slots, 9-slot hotbar, 2×2 / 3×3 recipe matcher, Furnace/Chest/Ender Chest state, `MC.Anvil`, and `MC.Brewing`. |
| 12 | `src/advancements.js` | 30 advancements across 5 tabs, prerequisite tree, semantic `emit()` triggers, toast queue, and save state export/import. |
| 13 | `src/entities.js` | 26 articulated mobs (including Ender Dragon & Wither bosses), AI, ranged & melee combat, Boats, Minecarts, Eye of Ender, Fishing Bobber, drops, primed TNT, and particles. |
| 14 | `src/player.js` | First-person AABB physics, DDA voxel raycasting, mining/placement, Shield blocking, Bow, Fishing, Elytra gliding, Status Effects, swimming, climbing, and Creative flight. |
| 15 | `src/storage.js` | Multi-world persistence (`MC.Storage`, save format v4 with v1–v3 backwards compatibility) via IndexedDB with `localStorage`/in-memory fallback and JSON export/import. |
| 16 | `src/multiplayer.js` | Zero-dependency multiplayer (`MC.Multiplayer`): Mode 1 `BroadcastChannel` local rooms and Mode 2 serverless P2P WebRTC (`OV2:` Offer/Answer codes), 20 Hz state sync, block edits, and chat. |
| 17 | `src/ui.js` | Title/world-select menu, HUD (hearts, armor, hunger, oxygen, XP, status effects, actionbar), Creative catalog, Crafting/Furnace/Chest/Ender Chest/Enchanting/Anvil/Brewing/Trading/Sign/Advancements/Multiplayer modals, settings, pause menu, and chat/command processor. |
| 18 | `src/main.js` | Application bootstrap, fixed-timestep simulation + render loop, `F5`/`V` camera modes, input handling, autosave, and world lifecycle. |

## Controls

| Input | Action |
|-------|--------|
| `W` `A` `S` `D` (or Arrow keys) | Move |
| `Mouse` | Look around |
| `Space` | Jump / Swim up (double-tap in Creative to toggle flight; tap mid-air with Elytra equipped to glide) |
| `Shift` | Sneak / Edge-guard / Descend (flying) / Dismount Boat or Minecart |
| `Ctrl` / double-tap `W` | Sprint |
| `Left Click` (hold) | Break block / Attack mob |
| `Right Click` (tap/hold) | Place block / Interact (Crafting Table, Furnace, Chest, Ender Chest, Enchanting Table, Anvil, Brewing Stand, Villager, Door, Trapdoor, Bed, Lever, Button, Repeater, Jukebox, Note Block, Sign) / Eat or Drink / Draw Bow / Raise Shield / Cast Fishing Rod / Throw Eye of Ender / Use Bucket or Flint & Steel / Equip Armor |
| `1`–`9` or `Scroll Wheel` | Select hotbar slot |
| `E` | Open / close Inventory (2×2 Crafting in Survival; 7-tab Creative Catalog in Creative) |
| `L` | Open / close Advancements screen |
| `Q` | Drop selected item |
| `F5` or `V` | Cycle camera perspective (First-Person → Third-Person Back → Third-Person Front) |
| `T` or `/` | Open chat / slash command bar |
| `F3` | Toggle debug HUD (FPS, XYZ, chunk, biome, light, camera mode) |
| `Esc` | Pause menu / close modal / release pointer |

## Multiplayer (Zero-Dependency)

Open the **Multiplayer** dialog from the Title screen or Pause menu:

1. **Local Multi-Tab (`BroadcastChannel`)** — Enter a room name and click **Host** in one tab and **Join** in another tab of the same browser (same origin) for instant local co-op.
2. **Serverless P2P WebRTC** — Click **Create Offer** on the host, copy the `OV2:...` offer token to the guest, paste the guest's `OV2:...` answer token back on the host, and connect directly with no signaling server or external STUN/TURN URLs.

## Crafting, Smelting, Anvil & Brewing Highlights

- **Tools, Weapons & Armor** — Wooden, Stone, Iron, and Diamond Pickaxes, Axes, Shovels, Swords, and Hoes; Leather, Iron, and Diamond Armor; Bow & Arrows; Shield; Flint & Steel; Bucket; Fishing Rod.
- **Workstations & Utility** — Crafting Table, Furnace, Chest, Ender Chest, Bed, Enchanting Table, Bookshelf, Anvil, Brewing Stand, Campfire, Lantern, Oak Sign, Jukebox, Note Block, Oak Boat, Minecart.
- **Redstone & Building** — Redstone Torch, Lever, Stone Button, Pressure Plate, Redstone Lamp, Piston, Sticky Piston, Redstone Repeater, Rail, Powered Rail, Stairs, Slabs, Doors, Trapdoors, Fences, Glass Panes, Iron Bars, Carpets, TNT.
- **Furnace Smelting** — Iron/Gold Ore → Ingots, Sand → Glass, Cobblestone → Stone, Logs → Coal (Charcoal), Raw meats/fish → Cooked food (fuels include Coal, Wood, Sticks, and Lava Buckets which cleanly return an empty Bucket).
- **Brewing & Anvil** — Power a Brewing Stand with Blaze Powder and brew Nether Wart + ingredients into Speed, Strength, Regeneration, Fire Resistance, Night Vision, or Invisibility potions; combine enchanted books, repair tools, and rename gear on an Anvil.

*(Open the in-game **Recipe Book** inside any Crafting screen to browse and auto-fill all 167 recipes.)*

## Slash Commands

Press `/` or `T` to open the command bar:

- `/help` — List available commands
- `/time set <day|noon|sunset|night|midnight|0..1>` — Change time of day
- `/gamemode <survival|creative|s|c>` — Switch game mode
- `/weather <clear|rain|snow>` — Change weather
- `/tp <x> <y> <z>` — Teleport player (supports `~` relative coordinates)
- `/give <item> [count]` — Add blocks or items to your inventory
- `/spawn <mob> [count]` — Spawn any of the 26 mobs (e.g., `pig`, `wolf`, `villager`, `wither`, `wither_skeleton`, `ender_dragon`)
- `/locate <stronghold|fortress>` — Locate the nearest Stronghold or Nether Fortress
- `/biome` — Display the biome at your current coordinates
- `/effect <speed|strength|regeneration|fire_resistance|night_vision|invisibility|absorption|wither|clear> [sec] [amp]` — Apply or clear status effects
- `/advancement <grant|revoke> <id|all>` — Grant or revoke advancements
- `/dimension <overworld|nether|end>` — Travel between dimensions
- `/portal [nether|end]` — Build and ignite a Nether or End Portal in front of you
- `/enchant <sharpness|knockback|efficiency|unbreaking|protection|power> <level>` — Enchant the held item
- `/xp <amount>` — Grant experience points
- `/seed` — Display the current world seed
- `/save` — Save the current world immediately

## License

Released under the [MIT License](LICENSE).
