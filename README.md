# OpenVoxel v4 (Open Minecraft)

**[Play Live in Your Browser](https://openvoxel.space.fast/)** — `https://openvoxel.space.fast/`

> **Note:** Built as an experiment pushing **Gemini 4 Neon** to engineer a full-featured, zero-dependency browser voxel game and online multiplayer platform.

OpenVoxel v4 is an open-source browser voxel sandbox and online multiplayer platform built with pure JavaScript, WebGL2, Web Audio, Web Workers, WebRTC, and Spacefast Edge Functions — zero npm dependencies, zero CDNs, and playable both as a fast split-bundle web app (`dist/`) and as a self-contained single-file offline HTML build (`dist/standalone.html` / `index.html`).

## Features

- **World Modes & Shareable Links** — Create worlds in **Default**, **Superflat**, **Skyblock** (L-island, starter chest, sand/cactus island, ore asteroid), or **Amplified** terrain modes, and share seeds, modes, blueprints, or room invites via URL parameters.
- **19 Biomes Across 3 Dimensions, Villages & Deep Dark** — **14 Overworld biomes**, **4 Nether biomes**, and **The End**. Explore Plains Villages with **5 Villager Professions** (Farmer, Librarian, Blacksmith, Cleric, Fletcher), tiered Emerald trading, Bells, and Iron Golems; Desert Pyramids; Dungeons; Nether Fortresses; Strongholds; and the **Deep Dark** biome featuring Deepslate, Sculk, Sculk Sensors, Sculk Shriekers, and the **Warden** boss (vibration detection, darkness heartbeat, and Sonic Boom attack).
- **27 Articulated 3D Mobs, Bosses & Travel** — Includes Pig, Cow, Sheep, Chicken, Wolf, Horse, Rabbit, Squid, Villager, Iron Golem, Zombie, Baby Zombie, Chicken Jockey, Skeleton, Spider, Creeper, Enderman, Slime, Witch, Ghast, Zombified Piglin, Blaze, Magma Cube, Wither Skeleton, **Ender Dragon**, **Wither**, and **Warden**. Ride Oak Boats and Minecarts, glide with Elytra + Fireworks, fish, block with Shields, and shoot Bows.
- **Automation Redstone & Mechanisms** — Full Redstone Dust, Torches, Levers, Buttons, Pressure Plates, Lamps, **Pistons & Sticky Pistons**, **Repeaters**, **Comparators**, **Observers**, **Hoppers**, **Dispensers**, **Droppers**, Rails & Powered Rails, Note Blocks, and Jukeboxes.
- **Dynamic Lighting, Water Shaders & Worker Meshing** — WebGL2 chunked 16×128×16 3-pass greedy mesher (`174` blocks, `132` items, `242` procedural 16×16 textures in a 256-layer `TEXTURE_2D_ARRAY`, `178` recipes) offloaded to a **Web Worker meshing pool** (`mesh_worker.min.js`) with automatic Blob/main-thread fallback. Features held-item dynamic lighting, animated reflective/refractive water shaders, smooth vertex AO, dual sky/block lighting, and **Low / Medium / High** graphics presets.
- **66 Real Sound Effects + Spatial Web Audio** — Ships `66` real encoded MP3 SFX clips (`assets/sfx/*.mp3` + `manifest.json`) with round-robin variation, pitch jitter, 3D stereo spatial panning, rain loop, cave reverb, underwater filtering, and automatic procedural Web Audio fallback when offline or opened via `file://`.
- **Online Multiplayer & Public Lobbies** —
  - **Online Rooms & Quick Match**: Serverless WebRTC signaling via Spacefast Functions (`/api/rooms`, `/api/rooms/[code]`), public lobby browser, shareable room codes, and automatic HTTP relay fallback if WebRTC fails.
  - **Local & Serverless Co-op**: Preserves zero-dependency `BroadcastChannel` multi-tab rooms and copy/paste manual WebRTC P2P (`OV2:`) handshakes.
  - Syncs 20 Hz smoothed 3D player avatars, custom skins, cosmetics, emotes, live block edits, mini-game events, and chat.
- **3D Proximity Voice Chat** — Real-time peer-to-peer WebRTC voice routed through Web Audio HRTF `PannerNode` 3D spatialization with distance attenuation, dimension isolation, Push-to-Talk (`V`), instant mute (`M`), noise gate, speaking indicators, and per-peer volume/mute controls.
- **3D Skin Studio** — Built-in 64×64 pixel-art skin editor with live rotatable 3D avatar preview, `12` starter skin presets, `6` drawing tools (Pencil 1px/2px, Eraser, Fill, Eyedropper, Shade), symmetry mirror mode, 40-step undo/redo, PNG & compact JSON export/import, local 20-slot wardrobe, and live multiplayer skin sync.
- **Voxel Market Cosmetic Shop (100% Free)** — `33` unlockable cosmetics (Capes, Hats, Particle Trails, Emotes, Tool Skins) purchased purely with play-earned **Voxel Coins (VC)** — zero real money. Includes a 500 VC welcome bonus, unlimited free coin faucet (+1,000 VC), deterministic 50%-off Daily Featured Deals, 4 Daily Quests, and a 7-day Login Streak.
- **Online Platform, Community Gallery, Leaderboards & Mini-Games** — Optional PBKDF2-authenticated accounts (`/api/auth`) with profile & cloud sync (`/api/profile`), Friend Codes & online presence, **Community Gallery** (`/api/gallery`) for publishing/browsing/liking/downloading Blueprints and Skins, **Top 50 Leaderboards** (`/api/leaderboard`), and built-in multiplayer **Mini-Games** (**Spleef**, **Build Battle**, and **Skywars**).
- **Blueprints** — Capture, rotate (`0°`/`90°`/`180°`/`270°`), preview, paste, and undo voxel structures (`B`), with `5` built-in starter blueprints, JSON import/export, and one-click Community Gallery publishing.
- **Survival Progression, Workstations & Persistence** — 30 Advancements (`L`), Enchanting Table, Anvil, Brewing Stand, Status Effects, Campfires, Signs, Ender Chests, 7-tab Creative catalog, Recipe Book, and IndexedDB Save v4 multi-world persistence with JSON export/import.

## How to Play

- **Play Online (Full Multiplayer, Voice, Gallery & Leaderboards):** Open **[https://openvoxel.space.fast/](https://openvoxel.space.fast/)**.
- **Play Offline (Zero Server Required):** Open `index.html` (or `dist/standalone.html`) directly in any modern browser (Chrome, Edge, Firefox, Safari).

## Build & Test

Requires Node.js 18+ with zero external dependencies:

```bash
# 1. Multi-file minified production bundle -> dist/
node build.mjs

# 2. Self-contained single-file offline bundle -> dist/standalone.html
node build.mjs --single-file
```

`node build.mjs` syntax-checks all 26 `src/*.js` modules, verifies zero external URLs/CDNs, minifies CSS/JS, builds `dist/index.html`, `dist/assets/style.min.css`, `dist/assets/game.min.js`, and `dist/assets/mesh_worker.min.js`, and copies `assets/sfx/` (67 files) and `functions/` (6 API handlers) into `dist/`.

### Automated Test Suites (133/133 Tests)

```bash
node tests/run_tests.mjs             # 32 tests — Core engine, lighting, mesher, mobs, bosses, portals, save v4
node tests/test_v4_integration.mjs   # 10 tests — Full 26-module v4 integration & command/UI hooks
node tests/test_modes_blueprints.mjs #  8 tests — World modes (Superflat/Skyblock/Amplified) & Blueprints
node tests/test_audio_v4.mjs         #  6 tests — 66 MP3 SFX manifest, spatial playback & offline fallback
node tests/test_worker_meshing.mjs   #  7 tests — Split/single-file builds & Web Worker bit-for-bit mesh parity
node tests/test_multiplayer_v4.mjs   #  8 tests — Spacefast lobby API, WebRTC signaling, HTTP relay & audio tracks
node tests/test_voice_v4.mjs         # 17 tests — HRTF 3D proximity voice, PTT/mute, distance & dimension gating
node tests/test_skin_studio.mjs      # 10 tests — 64x64 Skin Studio tools, UV regions, PNG/JSON & 3D preview
node tests/test_shop_v4.mjs          # 12 tests — Voxel Market catalog, VC economy, daily deals, quests & streaks
node tests/test_platform_v4.mjs      # 23 tests — Auth/PBKDF2, profiles, friends, gallery, leaderboards & mini-games
```

Browser end-to-end QA script: `tests/qa_v4_chrome.mjs`.

## Architecture

### Client Modules (`src/`, bundled in exact load order)

| # | Module | Responsibility |
|---|--------|----------------|
| 1 | `src/registry.js` | 174 blocks, 132 items, 242 textures, 19 biomes, 178 crafting recipes, smelting/fuel/brewing tables. |
| 2 | `src/graphics_presets.js` | Low/Medium/High graphics presets and dynamic held-item light metadata. |
| 3 | `src/world_modes.js` | Default, Superflat, Skyblock, and Amplified world modes plus shareable URL parameter parsing. |
| 4 | `src/noise.js` | Seeded PRNG and 2D/3D noise/FBM utilities. |
| 5 | `src/worldgen.js` | 19-biome Overworld/Nether/End generation, Villages, Deep Dark, Strongholds, Fortresses, Superflat, and Skyblock. |
| 6 | `src/lighting.js` | Dual 4-bit sky & block light BFS propagation and cross-chunk relighting. |
| 7 | `src/world.js` | Chunk streaming, block metadata, fluids, Redstone automation (Hoppers/Observers/Dispensers/Droppers/Comparators/Pistons/Repeaters), block entities, and structure locators. |
| 8 | `src/blueprints.js` | Structure capture, rotation, validation, paste/undo, 5 built-ins, and JSON serialization. |
| 9 | `src/mesher.js` | Per-chunk 3-pass greedy mesher with smooth vertex AO, biome tinting, and custom 3D block shapes. |
| 10 | `src/mesh_worker.js` | Off-thread Web Worker chunk meshing pool with deduplication and graceful fallback. |
| 11 | `src/textures.js` | Procedural 16×16 256-layer `TEXTURE_2D_ARRAY`, entity/skin atlas, and UI icons. |
| 12 | `src/models.js` | Articulated 3D box-UV rigs for all 27 mobs, player avatars, armor, capes, hats, boats, minecarts, and elytra. |
| 13 | `src/renderer.js` | WebGL2 renderer: dynamic lighting, animated water shaders, sky/clouds, particle trails, floating nametags, and held viewmodel. |
| 14 | `src/audio.js` | 66-clip MP3 SFX engine with spatial panning, pitch jitter, rain loop, and procedural Web Audio fallback. |
| 15 | `src/inventory.js` | 36-slot inventory, armor, crafting, Furnace/Chest/Ender Chest, Anvil, and Brewing Stand. |
| 16 | `src/advancements.js` | 30 advancements across 5 tabs with semantic triggers, toasts, and persistence. |
| 17 | `src/entities.js` | 27 articulated mobs (incl. Warden, Wither, Ender Dragon, 5 Villager professions), combat, vehicles, and particles. |
| 18 | `src/player.js` | First-person AABB physics, DDA raycasting, mining/placement, combat, shields, elytra, status effects, and flight. |
| 19 | `src/storage.js` | Save v4 multi-world persistence via IndexedDB with `localStorage`/memory fallback and JSON export/import. |
| 20 | `src/multiplayer.js` | Online lobbies, WebRTC signaling & DataChannels, HTTP relay fallback, audio track handoff, BroadcastChannel, and P2P handshakes. |
| 21 | `src/online_platform.js` | Online Platform client SDK (Auth, Profiles, Friends, Gallery, Leaderboards) and Mini-Games engine (Spleef, Build Battle, Skywars). |
| 22 | `src/voice.js` | WebRTC + Web Audio HRTF 3D proximity voice chat with PTT, mute, distance/dimension gating, and per-peer controls. |
| 23 | `src/skin_studio.js` | 64×64 pixel-art Skin Studio with live 3D preview, 12 starter presets, 6 tools, wardrobe, and PNG/JSON I/O. |
| 24 | `src/shop.js` | Free Voxel Market cosmetic shop (33 items), VC rewards/faucet, daily deals, quests, and login streaks. |
| 25 | `src/ui.js` | Title menu, HUD, Creative catalog, workstation/v4 modals, settings, pause menu, and slash command processor. |
| 26 | `src/main.js` | Bootstrap, fixed-timestep loop, camera modes, input bindings, autosave, and multiplayer/v4 subsystem orchestration. |

### Backend Functions (`functions/api/`) & Assets (`assets/`)

- `functions/api/rooms.js` & `functions/api/rooms/[code].js` — Public lobby directory, room lifecycle, WebRTC SDP/ICE signaling, heartbeat/TTL cleanup, and HTTP relay fallback.
- `functions/api/auth.js` — Account registration/login with PBKDF2 password hashing, HttpOnly session cookies, and guest progress migration.
- `functions/api/profile.js` — Profile sync, Friend Code lookup, friend list, and room presence.
- `functions/api/gallery.js` — Community Blueprint & Skin gallery with auto-seeded starter items, search/filter, likes, and downloads.
- `functions/api/leaderboard.js` — Top 50 leaderboards with user rank lookup and anti-spam bounds.
- `assets/sfx/` — 66 MP3 sound effects and `manifest.json`.

## Controls

| Input | Action |
|-------|--------|
| `W` `A` `S` `D` / Arrow keys | Move |
| `Mouse` | Look around |
| `Space` | Jump / Swim up (double-tap in Creative to fly; tap mid-air with Elytra to glide) |
| `Shift` | Sneak / Edge-guard / Descend / Dismount |
| `Ctrl` / double-tap `W` | Sprint |
| `Left Click` | Break block / Attack mob |
| `Right Click` | Place block / Interact / Trade / Eat / Bow / Shield / Fish / Bucket |
| `1`–`9` or `Scroll Wheel` | Select hotbar slot |
| `E` | Inventory / Creative Catalog |
| `B` | Blueprints Panel (`R` rotate, `Enter` paste, `Ctrl+Z` undo while previewing) |
| `G` | Emote Wheel |
| `L` | Advancements |
| `Q` | Drop selected item |
| `V` | Push-to-Talk (when Voice Chat is enabled) or cycle camera (`F5` always cycles camera) |
| `M` | Toggle Voice Chat mute |
| `T` or `/` | Open chat / slash command bar |
| `F3` | Toggle debug HUD |
| `Esc` | Pause menu / close modal |

## Slash Commands

Press `/` or `T` to run commands including:
`/help`, `/time set <day|noon|sunset|night|midnight|0..1>`, `/gamemode <survival|creative>`, `/weather <clear|rain|snow>`, `/tp <x> <y> <z>`, `/give <item> [count]`, `/spawn <mob> [count]` (including `warden`, `wither`, `ender_dragon`), `/locate <stronghold|fortress|village|deep_dark>`, `/mode <default|superflat|skyblock|amplified>`, `/blueprint`, `/shop`, `/skins`, `/online`, `/voice [on|off|mute|ptt|open]`, `/biome`, `/effect`, `/advancement`, `/dimension <overworld|nether|end>`, `/portal [nether|end]`, `/enchant`, `/xp`, `/seed`, `/save`.

## License

Released under the [MIT License](LICENSE).
