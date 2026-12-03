# Open Minecraft

**[Play Live in Your Browser](https://open-minecraft.space.fast/)** — `https://open-minecraft.space.fast/`

> **Note:** This project was built as a one-prompt experiment testing the capabilities of **Gemini 4 Neon**.

A zero-dependency, open-source browser voxel sandbox inspired by Minecraft. Built with pure JavaScript, WebGL2, and Web Audio, and bundled into a single standalone HTML file that runs offline straight from disk.

## Features

- **Infinite Procedural Worlds & Structures** — 10 biomes (Ocean, Beach, Plains, Forest, Birch Forest, Taiga, Desert, Mountains, River, and **The Nether**), caves, trees, ores, water, lava, flora, plus naturally generated **Plains Village Cottages**, **Desert Pyramids**, and **Underground Dungeons** with loot chests.
- **The Nether & Obsidian Portals** — Build a `4×5+` Obsidian frame and ignite it with **Flint & Steel** (or run `/portal`) to open a swirling violet Nether Portal and travel between the Overworld and The Nether (with per-dimension chunk/edit persistence, crimson fog, Netherrack caverns, Lava seas, hanging Glowstone, and Fire).
- **WebGL2 Voxel Engine** — Chunked 16×128×16 greedy-meshed geometry across 3 passes (solid, cutout, translucent), custom 3D blocks (Slabs, Doors, Fences, Beds, Fire, Portals, Torches, Ladders), seamless cross-chunk water, vertex ambient occlusion, dual sky + block light propagation (0–15), razor-sharp mip-0 held items, and an 80-layer procedural 16×16 pixel-art `TEXTURE_2D_ARRAY` (`55` blocks, `49` items).
- **Dynamic Atmosphere & Camera Effects** — Full day/night sky cycle (sunrise, noon, sunset, cratered Moon & twinkling square stars), volumetric cloud layer, clear/rain/snow weather, bow-draw FOV zoom, sprint FOV boost, damage roll tilt, portal swirl & sleep fade overlays.
- **Survival & Creative Modes** — Health, **Armor** (Leather, Iron, Diamond helmets/chestplates/leggings/boots with damage mitigation & durability), **XP Orbs & Leveling**, hunger, fall damage, drowning, oxygen bar, mining hardness/tool tiers, **Beds** (set spawn & sleep through night), **Water & Lava Buckets** (with Obsidian/Cobblestone fluid reactions), sprinting, swimming, ladder climbing, and Creative flight.
- **Inventory, Crafting, Smelting & Storage** — 36-slot inventory + 4 armor slots + 9-slot hotbar, 2×2 hand crafting, 3×3 Crafting Table with Recipe Book, functional Furnaces (Coal, Wood, Lava Bucket fuel), and persistent Chests.
- **Mobs, Ranged Combat & Physics** — Passive and hostile 3D articulated mobs (Pig, Cow, Sheep, Zombie, Creeper, Skeleton), melee combat, **Bow & Arrows** (hold right-click to draw & release), XP & loot drops with magnetic pickup, primed TNT chain explosions, and ambient ember/portal particles.
- **Procedural Web Audio** — Zero audio asset files; synthesized footsteps, block break/place, splashes, combat hits, bow twang, XP chimes, level-up fanfare, door creak, water/lava fizz, flint sparks, portal shimmer, sleep chime, and ambient music.
- **Multi-World Persistence** — Create, load, delete, export, and import worlds as JSON (preserving both Overworld & Nether edits, armor, XP, and spawn points). Uses IndexedDB (`open-minecraft-db`) with automatic fallback to `localStorage` and in-memory storage.
- **Zero External Dependencies** — No npm packages, no CDN links, no external fonts or textures.

## How to Play

Play instantly online at **[https://open-minecraft.space.fast/](https://open-minecraft.space.fast/)**, or run offline with no build step or local server required:

1. Open `index.html` (or `dist/index.html`) directly in any modern browser (Chrome, Edge, Firefox, Safari) by double-clicking it.
2. Choose **Create World** (pick a name, optional seed, and Survival or Creative mode) or load an existing world.
3. Click the viewport to lock the mouse cursor and start playing.

## How to Rebuild & Test

Requires Node.js 18+ with zero external dependencies:

```bash
node build.mjs
node tests/run_tests.mjs
```

`build.mjs`:
1. Syntax-checks all 15 `src/*.js` modules with `node --check`.
2. Validates that there are no stray closing script tags, no external HTTP/CDN URLs, no `<link>` tags, and no external `src=` attributes.
3. Inlines all 15 modules in load order into `src/shell.html`.
4. Writes `dist/index.html` and copies it to `../index.html`, printing per-module and total size/line counts.

`tests/run_tests.mjs` runs the permanent zero-dependency automated test suite across all core subsystems (Registry, Noise, WorldGen + Structures + Nether, Lighting, World + Portals + Fluid Reactions, 3-Pass Mesher, Inventory + Armor + Crafting/Furnace/Chest, Player + XP + Bow + Doors/Beds/Slabs/Fences/Buckets, Entities, and Storage).

## Architecture (`src/`)

All modules share the global `window.MC` namespace via plain browser IIFEs and are bundled in the exact order below:

| # | Module | Responsibility |
|---|--------|----------------|
| 1 | `src/registry.js` | Block IDs (`MC.BLOCKS`), item IDs (`MC.ITEMS`), texture layer IDs (`MC.TEX`), biomes, block/item metadata, crafting recipes, and smelting recipes. |
| 2 | `src/noise.js` | Seeded PRNG and 2D/3D simplex/value/FBM noise utilities. |
| 3 | `src/worldgen.js` | Biome selection, heightmaps, caves, ore veins, trees, flora, and water/lava placement. |
| 4 | `src/lighting.js` | Dual 4-bit sky light and block light BFS flood-fill and incremental relighting. |
| 5 | `src/world.js` | Chunk storage/streaming, block & light queries, block entities (chests/furnaces), fluid ticks, and modification export/import. |
| 6 | `src/mesher.js` | Per-chunk solid, cutout, cross-plant, and translucent mesh builder with face culling and smooth AO. |
| 7 | `src/textures.js` | Procedural 16×16 pixel-art `TEXTURE_2D_ARRAY` generator (80 layers, including 8 break-crack stages and Nether/building blocks) and 32×32 UI item/block icon data URLs. |
| 8 | `src/renderer.js` | WebGL2 renderer: chunk VAOs, sky dome, clouds, water/lava wave shader, target wireframe, crack overlay, dynamic 3D box batching, and held item viewmodel. |
| 9 | `src/audio.js` | Procedural Web Audio synthesizer for SFX and ambient background music. |
| 10 | `src/inventory.js` | Hotbar, 36-slot inventory, 2x2 / 3x3 recipe matcher, furnace smelting state, and chest slot management. |
| 11 | `src/entities.js` | Passive/hostile mobs, AI, combat, dropped item entities, primed TNT, and particles. |
| 12 | `src/player.js` | First-person AABB physics, voxel raycasting, mining progression, placement, hunger/health, swimming, climbing, and Creative flight. |
| 13 | `src/storage.js` | Multi-world persistence (`MC.Storage`) via IndexedDB with `localStorage` & in-memory fallback, JSON export/import, and user settings. |
| 14 | `src/ui.js` | Title/world-select menu, HUD (hearts, hunger, oxygen, hotbar, crosshair), inventory/crafting/furnace/chest modals, settings, pause menu, and chat overlay. |
| 15 | `src/main.js` | Application bootstrap, fixed-timestep simulation + render loop, autosave, world lifecycle, and slash command dispatcher. |

## Controls

| Input | Action |
|-------|--------|
| `W` `A` `S` `D` | Move |
| `Mouse` | Look around |
| `Space` | Jump / Swim up (double-tap in Creative to toggle flight) |
| `Shift` | Sneak / Descend (flying) |
| `Ctrl` / double-tap `W` | Sprint |
| `Left Click` (hold) | Break block / Attack mob |
| `Right Click` (tap/hold) | Place block / Interact (Crafting Table, Furnace, Chest, Door, Bed) / Eat food / Draw & release Bow / Use Bucket or Flint & Steel / Equip Armor |
| `1`–`9` or `Scroll Wheel` | Select hotbar slot |
| `E` | Open / close Inventory & 2x2 Crafting |
| `Q` | Drop selected item |
| `T` or `/` | Open chat / command bar |
| `F3` | Toggle debug HUD (FPS, XYZ, chunk, biome, light) |
| `Esc` | Pause menu / close modal / release pointer |

## Crafting & Smelting Guide

### Key Crafting Recipes

| Result | Grid | Ingredients |
|--------|------|-------------|
| **Planks (x4)** | 2x2 | 1 Oak, Birch, or Spruce Log |
| **Sticks (x4)** | 2x2 | 2 Planks stacked vertically |
| **Crafting Table** | 2x2 | 4 Planks (2x2 square) |
| **Torch (x4)** | 2x2 | 1 Coal over 1 Stick |
| **Furnace** | 3x3 | 8 Cobblestone in a ring |
| **Chest** | 3x3 | 8 Planks in a ring |
| **Pickaxe** | 3x3 | 3 Material across top row + 2 Sticks down center |
| **Axe** | 3x3 | 3 Material (top-left L) + 2 Sticks down center |
| **Shovel** | 3x3 | 1 Material on top + 2 Sticks below |
| **Sword** | 3x3 | 2 Material stacked vertically + 1 Stick at bottom |
| **Ladder (x3)** | 3x3 | 7 Sticks in an `H` shape |
| **Bricks** | 2x2 | 4 Brick Items |
| **TNT** | 3x3 | Alternating Sand & Coal/Redstone |
| **Bow & Arrows (x4)** | 3x3 | 3 Sticks + 3 Wool (Bow); Cobblestone + Stick + Wool (Arrows) |
| **Flint & Steel** | 2x2 | 1 Iron Ingot + 1 Gravel |
| **Bucket** | 3x3 | 3 Iron Ingots in a `V` shape |
| **Bed** | 3x3 | 3 Wool over 3 Planks |
| **Oak Door (x3) / Fence (x3) / Slabs (x6)** | 3x3 | 6 Planks (Door); 4 Planks + 2 Sticks (Fence); 3 Planks or Cobblestone across (Slabs) |
| **Armor (Helmet / Chestplate / Leggings / Boots)** | 3x3 | Classic armor shapes using Leather, Iron Ingots, or Diamonds |

*(Tool materials: Planks, Cobblestone, Iron Ingot, Diamond. Higher tiers mine faster and unlock tougher ores such as Iron, Gold, Diamond, and Redstone.)*

### Furnace Smelting

Right-click a placed **Furnace**, add fuel (Coal, Planks, Logs, or Sticks) to the bottom slot, and place an input item in the top slot:

| Input | Output |
|-------|--------|
| Iron Ore | Iron Ingot |
| Gold Ore | Gold Ingot |
| Sand | Glass |
| Cobblestone | Stone |
| Oak / Birch / Spruce Log | Coal (Charcoal) |
| Raw Porkchop | Cooked Porkchop |
| Raw Beef | Cooked Beef |

## Slash Commands

Press `/` or `T` to open the command bar:

- `/help` — List available commands
- `/gamemode survival` | `/gamemode creative` (or `0` / `1`) — Switch game mode
- `/time set <day|noon|sunset|midnight|0..1>` — Change time of day
- `/weather <clear|rain|snow>` — Change weather
- `/tp <x> <y> <z>` — Teleport player to coordinates
- `/give <block_or_item> [count]` — Add blocks or items to your inventory
- `/dimension <overworld|nether>` — Travel between the Overworld and The Nether
- `/portal` — Build and ignite an Obsidian Nether Portal in front of you
- `/xp <amount>` — Grant experience points (and level up)
- `/spawn <pig|cow|sheep|zombie|creeper|skeleton>` — Spawn a mob nearby
- `/seed` — Display the current world seed
- `/save` — Save the current world immediately

## License

Released under the [MIT License](LICENSE).
