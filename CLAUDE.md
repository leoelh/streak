# Streak.

A private, multi-profile personal dashboard: habits, finances, and a trading journal in one app. Built as a static site (plain HTML/CSS/JS, no framework, no build step) with Supabase as the backend.

The name is always written **`Streak.`** — lowercase-sensitive, with the trailing period. Never "Streak", never "STREAK".

---

## 1. Core concept

One shared app, several **profiles**. A profile is a person (starts with two, more can be added at any time). Each profile has its own habits, its own finances, its own trades.

**One shared account.** Everyone signs in with the same email and password, then picks a profile. Profiles are not private from each other — anyone signed in sees everything, and switching profiles is a switch of *whose data you are working on*, not of what you are allowed to see. The privacy boundary is the login, and there is only one.

**Sections:**
1. **Habits** — daily check-ins, streaks, comparison and competition between profiles
2. **Tasks & Objectives** — a to-do list (with voice notes) and longer-run goals with progress
3. **Planner** — a week at a glance, and each day split into hours with timed events
4. **Finances** — income and expenses by category, monthly view
5. **Trading** — trade journal with structured fields and performance charts
6. **Games** — tic-tac-toe and Connect 4 against each other, a move at a time; spear fishing and archery for high scores; a daily challenge with the same round for everyone; and **Kindlekeep**, a base-building strategy game paid for in gold earned by ticking habits and finishing tasks, where the profiles raid each other's keeps (with raid tickets) and computer villages in the Wild lands (as often as they like) (guarded by trained guards and a hero kept home; with revenge, shields, trophies, leagues and monthly seasons) and defend the realm in a tower-defence campaign: 100 generated levels over five worlds, Endless, a Daily map and a Weekly boss. Every game event reaches the other profile through the bell (notifications), never the chat

---

## 2. Tech stack

| Layer | Choice |
|---|---|
| Frontend | Plain HTML5, CSS3, vanilla JS (ES modules) |
| Backend | Supabase (Postgres, Auth, Row Level Security) |
| Client lib | `@supabase/supabase-js` v2 via CDN ESM import |
| Charts | Chart.js via CDN |
| 3D (game pages only) | Three.js 0.170.0, jsDelivr's ESM builds (`…/three@0.170.0/+esm` and its add-ons), loaded by Kindlekeep when a 3D screen opens |
| Hosting | GitHub Pages |

**Constraints:**
- No npm, no bundler, no framework. Everything must run by opening `index.html` on a static host.
- Only the Supabase **anon** key ships in the client. All real protection lives in RLS policies, never in JS.
- No `localStorage` for anything that matters — Supabase is the source of truth. Session persistence via the Supabase client's own storage is fine.

---

## 3. File structure

```
/
├── index.html              # Login
├── profiles.html           # Profile picker (post-login)
├── habits.html
├── tasks.html
├── planner.html
├── plans.html
├── wellbeing.html
├── games.html
├── keep.html               # Kindlekeep: full screen, no top bar
├── finances.html
├── trading.html
├── backtest.html
├── settings.html
├── manifest.json           # Installable app (Add to Home Screen): name, icons, colours
├── sw.js                   # Service worker: network first (pages revalidated past the browser cache), offline fallback only. Never caches Supabase
├── sql/                    # Standalone migrations, run in the Supabase editor
├── tools/pack-3d.mjs       # Dev only: `node tools/pack-3d.mjs` packs the KayKit models used into assets/3d/game. Never loaded by the app
├── tools/raid-rules.mjs    # Dev only: `node tools/raid-rules.mjs` writes serverRules() into the raids migration's rules row
├── art-packs/              # The raw KayKit packs (git-ignored, never committed): the packer's source
├── tests/raid-sim.mjs      # Dev only: `node tests/raid-sim.mjs` (the rules row, pathing for every hero, replays). Never loaded by the app
├── tests/raid-balance.mjs  # Dev only: `node tests/raid-balance.mjs` (hundreds of raids: careless / sensible / smart on town hall 1, 3, 5)
├── tests/wild-sim.mjs      # Dev only: `node tests/wild-sim.mjs` (every Wild lands camp valid, the balance by tier, replays)
├── tools/wild-rules.mjs    # Dev only: `node tools/wild-rules.mjs` writes wildRules() into the Wild lands migration's rules row
├── css/
│   ├── tokens.css          # Design tokens only — colors, type, spacing, radii
│   ├── base.css            # Reset, typography, layout primitives
│   └── components.css      # Buttons, cards, tables, modals, forms, nav
├── js/
│   ├── splash.js           # Opening splash on phones. Classic script in <head>, not a module
│   ├── supabase.js         # Client init, exported singleton
│   ├── auth.js             # Sign in/out, session guard, redirect logic
│   ├── profiles.js         # Profile CRUD, active-profile state
│   ├── presence.js         # Online status: heartbeat + top-bar strip
│   ├── chat.js             # Chat icon, panel, polling, mark-as-read. Only what people type
│   ├── notifications.js    # The bell: game events, every page; one 30s poll (game_notify_poll) that also feeds the Games dot
│   ├── turns.js            # The Games tab's dot (your turn, raids, revenge, chests); painted by the bell's poll
│   ├── gold.js             # Gold counter in the top bar, every page
│   ├── rewards.js          # Real life pays: reward claims, coin flight, chest screen
│   ├── habits.js
│   ├── tasks.js            # Tasks, objectives, voice notes (recorder, waveform player, download)
│   ├── planner.js          # Week strip + hour-by-hour day, planner_events
│   ├── plans.js
│   ├── wellbeing.js
│   ├── games.js            # Game cards, daily challenge, canvas games, turn-based boards
│   ├── keep.js             # Kindlekeep page: HUD, sheets, build/upgrade/move, heroes, attack, log
│   ├── keep-scene.js       # Kindlekeep's base on canvas: camera, gestures, render loop
│   ├── keep-paint.js       # Kindlekeep paint box: shapes, textures, sprite cache, and the canvas memory budget (canvasScale, fitScale, Graphics High/Low)
│   ├── keep-art.js         # Kindlekeep palette and the cast: each character's look (build, clothes, armour, what it carries), the creatures drawn whole
│   ├── keep-rig.js         # Kindlekeep people as jointed figures: skeleton, poses (walk, run, idle, attacks, hit, death), parts painted once into an atlas
│   ├── keep-art-buildings.js # Kindlekeep buildings: one drawing per type, still parts as sprites, live parts per frame
│   ├── keep-world.js       # Kindlekeep landscape: ground chunks, river, cliff, trees, critters, day/night, the shield dome
│   ├── keep-life.js        # Kindlekeep's living village: pooled villagers with jobs, grid pathing, props, raid reactions, moods, weather, events, taps
│   ├── keep-ranges.js      # Kindlekeep ranges on the ground: defences, guard posts, traps, a hero's reach (measured as the raid measures them)
│   ├── keep-data.js        # Kindlekeep catalogue: characters, building blurbs, timing rules
│   ├── keep-balance.js     # Kindlekeep BALANCE: every number in the game (troops, defences, loot, campaign, real-life pay, trophies, leagues, seasons, shields, revenge, achievements)
│   ├── keep-league.js      # Kindlekeep league badges (SVG) and the words for trophies, shields, seasons
│   ├── keep-sim.js         # Kindlekeep's battle: deterministic, no DOM (raids, replays, tests): path-distance targeting, guards, specials
│   ├── keep-wild.js        # Kindlekeep Wild lands: computer villages laid out from a seed (no DOM), their names, power and pay
│   ├── keep-wildmap.js     # Kindlekeep Wild lands map: its own 3D stage, the six villages on a road, their sheets, the board
│   ├── keep-3d.js          # Kindlekeep 3D stage, reusable: loads Three.js, renderer, camera tied to the 2D scene's, sun and sky by the hour (a light, moonlit night), shadows, snow, stats, dispose
│   ├── keep-world3d.js     # The keep in 3D: the valley (ground, cliff, river, roads, bridge, mountains, trees, rocks, tufts), obstacles, build-mode marks; the kit loader and instancing
│   ├── keep-buildings3d.js # The keep's buildings in 3D: a model per type and stage, build stages, walls and paths instanced, ghosts, ranges as rings, selection, night glows
│   ├── keep-actors.js      # 3D people (KayKit Adventurers, merged, cross-faded clips, feet that don't slide) and low-poly animals (Rio, Leah, pets, chickens); reusable
│   ├── keep-village3d.js   # Draws keep-life's village in 3D: each person's clip by what it's doing, the heroes by the hall, the animals
│   ├── keep-battle.js      # Kindlekeep raid screen: hand, energy, drawing, results, replays
│   ├── keep-raid3d.js      # A raid in 3D: troops, guards, siege, shots and the drop zone in the keep's stage (pooled)
│   ├── keep-kit.js         # The tooltip kit buttons share (raid and campaign): press and hold shows what it does
│   ├── keep-sprites.js     # Kindlekeep campaign figures: sprite sheets rendered once from the 3D models (5 animations × 3 facings), cached in IndexedDB
│   ├── keep-portraits.js   # Hero portraits rendered once in 3D (cached in memory and IndexedDB), and the hero window's turning model
│   ├── keep-levels.js      # Kindlekeep campaign levels from a seed: 5 worlds × 20, tutorial, Daily, Endless, Weekly
│   ├── keep-maps.js        # Kindlekeep campaign map geometry: measured roads, build spots (worked out), scenery
│   ├── keep-td.js          # Kindlekeep campaign battle: towers, specials, enemies, bosses, hero, spells, waves (no DOM)
│   ├── keep-campaign.js    # Kindlekeep campaign screen: canvas loop, HUD, build menus, boss bar, effects, results
│   ├── keep-campaign-art.js # Kindlekeep campaign drawings: biome ground, pads, projectiles, effects
│   ├── keep-worldmap.js    # Kindlekeep world map: 100 level nodes on a scrolling painted road, the level sheet
│   ├── keep-sound.js       # Kindlekeep sound effects, synthesised (off by default)
│   ├── keep-debug.js       # Kindlekeep memory overlay (?debug=1 only): fps, canvases, MP, entities, levels, page loads
│   ├── accounts.js
│   ├── finances.js
│   ├── trading.js
│   ├── backtest.js
│   ├── settings.js
│   ├── greetings.js        # The line under each page heading
│   ├── charts.js           # All Chart.js config in one place
│   ├── constants.js        # Dropdown option lists (sessions, setups, emotions…)
│   └── ui.js               # Shared helpers: modal, toast, empty state, format, confetti
└── assets/                 # App icons (icon-192/512, maskable, apple-touch, favicon)
    └── 3d/game/            # Kindlekeep's 3D models, packed (kit.glb, gear.glb, anims.glb, six Adventurers and four Skeletons .glb): KayKit, CC0, by Kay Lousberg
```

**Rules:**
- One JS module per section. No cross-imports between section modules — shared logic goes in `ui.js` or `constants.js`.
- Every page `<head>` carries the same installable-app block right under `<title>` (viewport meta, manifest, icons, theme-color, status-bar style, `js/splash.js`, service worker). A new page copies it. `splash.js` must stay a plain synchronous `<script>`, not a module, so it runs before the first paint. Those theme-color hex values are the one allowed exception to the tokens-only colour rule, because the browser reads them before CSS loads.
- Every page imports `auth.js` first and redirects to `index.html` if there's no session.
- Never hardcode a dropdown option inside a page — it comes from `constants.js`.

---

## 4. Data model

```sql
-- profiles: one row per person. Not tied to an auth user — there is only one
-- account, and every profile in the table belongs to it.
profiles (
  id            uuid pk,
  name          text,
  avatar_color  text,
  exchange_rate numeric,   -- manual, MAD per 1 USD. Display only, never applied on save.
  last_seen     timestamptz,          -- presence heartbeat, written every 2 min
  show_online_status boolean default true,  -- top-bar dot/label shown to others
  chat_enabled  boolean default true, -- top-bar chat icon for this profile
  can_clear_chats boolean default false, -- owner-only: may clear whole conversations from both sides
  created_at    timestamptz
)

-- messages: one-to-one chat between profiles. No attachments, no editing.
messages (
  id           uuid pk default gen_random_uuid(),
  sender_id    uuid not null references profiles(id) on delete cascade,
  recipient_id uuid not null references profiles(id) on delete cascade,
  body         text not null check (length(btrim(body)) between 1 and 2000),
  read_at      timestamptz,
  created_at   timestamptz not null default now()
)

habits (
  id, profile_id, name, icon, target_per_week int,
  active boolean, created_at
)

habit_entries (
  id, habit_id, date date, completed boolean,
  unique (habit_id, date)
)

tasks (
  id, profile_id, title text, notes text,
  due_date date, priority text check (priority in ('low','medium','high')),
  done boolean, completed_at timestamptz, created_at
)

-- task_audio: voice notes on a task. The file lives in the private
-- `task-audio` storage bucket at {profile_id}/{task_id}/{uuid}.{m4a|webm},
-- read through signed URLs. Rows cascade with their task; the files do not
-- (Supabase won't delete storage objects from SQL), so the app removes the
-- files first whenever a note, a task or a profile is deleted.
task_audio (
  id uuid pk, task_id uuid references tasks(id) on delete cascade,
  path text unique, mime_type text,           -- bare type: 'audio/mp4' | 'audio/webm'
  duration_ms int check (duration_ms between 0 and 125000),  -- measured while recording
  size_bytes int,
  peaks smallint[],   -- waveform bar heights 0–100 (~40), decoded once when recorded.
                      -- Nullable: older notes are decoded on the fly, or get placeholder bars
  created_at
)

-- planner_events: timed blocks on a day. end_time may be 24:00 (until midnight).
-- color is a key from EVENT_COLOURS in constants.js, never a hex.
planner_events (
  id uuid pk, profile_id uuid references profiles(id) on delete cascade,
  title text check (length(btrim(title)) between 1 and 120),
  date date, start_time time, end_time time check (end_time > start_time),
  color text default 'ember', created_at
)

objectives (
  id, profile_id, title text, notes text,
  target_value numeric, current_value numeric, unit text,
  deadline date, status text check (status in ('active','achieved','abandoned')),
  created_at
)

-- profile_options: the editable dropdown lists. A profile with no rows of a
-- given kind falls back to the seeds in constants.js.
profile_options (
  id, profile_id,
  kind text check (kind in ('instrument','session','setup','emotion')),
  value text, sort_order int, created_at,
  unique (profile_id, kind, value)
)

finance_categories (
  id, profile_id, name, kind text check (kind in ('income','expense')), color
)

finance_entries (
  id, profile_id, category_id, amount numeric,
  date date, note text
)

trades (
  id, profile_id,
  date date, instrument text, direction text,   -- 'long' | 'short'
  session text, setup text, emotion text,
  entry numeric, exit numeric, stop numeric, target numeric,
  rr numeric, pnl numeric, size numeric,
  outcome text,                                  -- 'win' | 'loss' | 'breakeven'
  notes text, screenshot_url text,
  created_at
)

trading_rules (
  id, profile_id, rule text, active boolean
)

-- game_scores: one row per solo round (spear fishing, archery).
-- daily_date is null for free play. A daily round's row is written when the
-- round starts (score 0, finished_at null) and updated with the score, so
-- the unique index is what makes it one try a day.
game_scores (
  id uuid pk, profile_id uuid references profiles(id) on delete cascade,
  game text check (game in ('fishing','archery')),
  score int check (score between 0 and 1000000),
  daily_date date, finished_at timestamptz, created_at,
  unique (profile_id, game, daily_date)   -- nulls are distinct: free play is unlimited
)

-- game_matches: tic-tac-toe and Connect 4, a move at a time.
-- board is a flat jsonb array, row by row from the top-left: 9 or 42 cells,
-- 0 empty, 1 player_one's, 2 player_two's. moves is the cells in play order.
-- A move is written only where move_count is still the one it was played on.
game_matches (
  id uuid pk, game text check (game in ('tictactoe','connect4')),
  player_one uuid, player_two uuid,       -- profiles; player_one moves first (X, ember)
  board jsonb, moves jsonb, move_count int,
  turn uuid,                              -- whose move; null once it's over
  winner uuid, win_line jsonb,            -- winner null for a draw
  status text check (status in ('active','won','draw','resigned')),
  rematch_of uuid references game_matches(id),
  created_at, updated_at, finished_at
)

-- Kindlekeep. Every table below is READ-ONLY to the app: one `for select`
-- policy, no write policy. All writes go through the security definer
-- functions in sql/2026-11-kindlekeep.sql (game_open, game_claim_habit,
-- game_claim_task, game_build, game_upgrade, game_move, game_collect,
-- game_finish_now, game_upgrade_character) and
-- sql/2026-11-kindlekeep-attacks.sql (game_attack_start, game_attack_finish,
-- game_mark_defenses_seen) and sql/2026-12-kindlekeep-village.sql
-- (game_build_many, game_move_many, game_upgrade_many: walls, traps and
-- selections in one go, all or nothing; game__land_ok is the one place the
-- plot's size lives, and game__fits is rebuilt on it).
game_profiles (
  profile_id uuid pk references profiles(id) on delete cascade,
  gold int check (gold >= 0), gems int, trophies int,
  timezone text,            -- what "today" means for this profile's rewards, set once
  shield_until timestamptz, -- nobody may raid this keep before then, except for revenge
  peak_trophies int, season_peak int,   -- all-time and this season's highest (round 4)
  created_at, updated_at
)

-- The balance, as data (re-running the migration upserts it).
game_building_types (type pk, name, width, height, max_level, sort)
game_building_levels (type, level, cost, build_seconds, town_hall,
  hitpoints, damage, range,   -- unused since round 2: combat numbers are BALANCE.buildings
  gold_per_hour, capacity, pk (type, level))
game_building_limits (type, town_hall, max_count, pk (type, town_hall))
game_character_types (key pk, rarity, sort)
game_character_levels (rarity, level, pieces, gold, pk (rarity, level))

game_buildings (
  id uuid pk, profile_id, type, level int,   -- level 0 = first build still under way
  x int, y int,                              -- 0..31 on the 32×32 plot (keeps on the old 20×20 moved +6, once: game_profiles.plot_size)
  upgrading_to int, upgrade_ends_at timestamptz,  -- both set while building, both null otherwise
  collected_at timestamptz,                  -- gold mines: last emptied
  created_at
)

game_characters (
  profile_id, character references game_character_types(key),
  level int, pieces int, obtained_at, pk (profile_id, character)
)

-- The reward ledger. The unique key IS the anti-farming rule.
game_rewards (
  id uuid pk, profile_id,
  source text check (source in ('habit','task','daily_chest','streak_chest','starter')),
  source_id text,   -- habit id, task id, milestone, or ''
  date date,        -- tick day / task's creation day / chest day / streak run's first day
  gold int, gems int, contents jsonb, created_at,
  unique (profile_id, source, source_id, date)
)

-- game_battle_rules: one row (id = 1), the raid numbers the server checks,
-- mirrored from BALANCE in js/keep-balance.js (serverRules(): energy in
-- thousandths, no_drop, star_percent, and each hero's special `charge` in ticks).
-- Version 2 since sql/2026-12-kindlekeep-defenders.sql.
game_battle_rules (id int pk check (id = 1), rules jsonb, updated_at)

-- game_attacks: one row per raid, written only by game_attack_start and
-- game_attack_finish. Field tiles: the 32×32 plot sits at (3, 3) inside a
-- 38×38 field; troops land anywhere on it at least no_drop tiles from a building.
game_attacks (
  id uuid pk, attacker uuid, defender uuid,    -- profiles; attacker <> defender
  status text check (status in ('active','finished','abandoned')),
  seed int, sim_version int,                   -- the battle's seed; BALANCE.version it ran under
  layout jsonb,       -- defender's finished buildings at the start: id, type, level, x, y, w, h, stock
  deck jsonb,         -- [{ key, level }] in cycle order
  defenders jsonb,    -- guards on duty [{ id, kind, post }] and the home hero [{ id: 'hero', hero, level }] at the start
  deploys jsonb,      -- [{ card, x, y, tick }], x and y in field tiles to 0.1; a special is { card, ability: true, tick }
  fallen jsonb,       -- the guard ids the raid killed (deleted from game_guards)
  destroyed jsonb,    -- ids of the buildings that fell (walls included, traps not)
  ticks int,          -- how long it lasted (20 a second): a replay stops there, so a retreat replays exactly
  stars int, destruction int, town_hall_destroyed boolean,
  defender_gold int, loot_available int,        -- at the start
  gold_stolen int, vault_stolen int, mine_stolen int,
  trophies_delta int, defender_trophies_delta int,   -- what the raid did to each side's trophies
  shield_hours int,                             -- the shield it left on the defender
  revenge_of uuid,                              -- this raid answers that one (a revenge)
  revenge_attack uuid,                          -- on a raid that was answered: the revenge raid
  defender_seen_at timestamptz,                 -- null = the defence log's red dot
  created_at, finished_at
)

-- Defenders (sql/2026-12-kindlekeep-defenders.sql). game_profiles.home_hero
-- text: the hero kept home to defend (it can't join a raid).
-- The land (sql/2026-12-kindlekeep-village.sql). game_profiles.plot_size int (32).
game_land_rules (id = 1, rules jsonb)   -- MIRRORS BALANCE.land: grid, open, obstacle, road, rings, kinds (cost by ring, weight)
game_obstacles (profile_id, id smallint, kind, x, y, ring, cleared_at, pk (profile_id, id))
  -- 2 × 2 patches covering the land outside the open middle, laid out once per keep
  -- (game__ensure_land: every patch but the road in from the south, kind by a hash);
  -- cleared ones keep their row with cleared_at set
game_keep_rules (id = 1, rules jsonb)   -- MIRRORS BALANCE.keep: builders (start, max, gem prices), the blacksmith's discount
-- game_profiles.builders int (2): game_hire_builder adds one, at a builder's hut
game_guard_types (kind pk, name, town_hall, cost, train_seconds, sort)  -- spearman 1, archerguard 2, knightguard 3
game_guards (id uuid pk, profile_id, post uuid references game_buildings on delete cascade,
  kind references game_guard_types, ready_at timestamptz, created_at)   -- on duty once ready_at has passed

-- The campaign (sql/2026-11-kindlekeep-worlds.sql, which replaces the first
-- campaign file). game_rewards' source also allows 'campaign':
--   't<tier>:<w>-<l>:s<n>' / ':heroic' / ':iron' on 2000-01-01 (once ever),
--   'replay:<n>' on the day, 'daily:play' / 'daily:win' on the day,
--   'endless:<waves>' on the week; the Weekly boss's chest is a daily_chest
--   row with source_id 'weekly-boss' on the week.
game_characters.xp int        -- campaign XP; the campaign level comes from it
game_campaign_rules (id = 1, rules jsonb)   -- MIRRORS BALANCE.campaign.rewards
game_campaign_state (profile_id pk, tier int, prestiged_at)
game_campaign_progress (profile_id, tier, world 1..5, level 1..20, stars 0..3,
  heroic bool, iron bool, wins, pk (profile_id, tier, world, level))
game_campaign_runs (id uuid pk, profile_id, mode check in ('normal','heroic','iron','daily','endless','weekly'),
  tier, world, level, period date, hero, status, result, started_at, finished_at)
game_campaign_daily (profile_id, day, score, finished_at, pk (profile_id, day))       -- one try a day
game_campaign_endless (profile_id, week, best, pk (profile_id, week))
game_campaign_weekly (profile_id, week, attempts, damage, pk (profile_id, week))

-- The living village (sql/2026-12-kindlekeep-village-and-replays.sql): no table, one
-- read-only function, game_village(profile) -> { habits, done, streak,
-- under_attack, visits }. Visits are 'visit' rows in game_notifications,
-- written by the scout's app (key 'visit:<by>:<day>', once a day).

-- The rivalry (sql/2026-12-kindlekeep-rivalry.sql). game_rewards' source also
-- allows 'habit_shield' ('' on the day), 'season_chest' (league, on the season)
-- and 'achievement' (key, on 2000-01-01).
game_rivalry_rules (id = 1, rules jsonb)    -- MIRRORS rivalryRules(): { version, life, rivalry }
game_season_state (id = 1, season date)     -- the first day of the month now running
game_season_results (season date, profile_id, trophies, peak, league, rank,
  chest jsonb, claimed_at, pk (season, profile_id))   -- history, and the season chest
game_achievements (profile_id, key, unlocked_at, chest jsonb, claimed_at, pk (profile_id, key))

-- Wild lands (sql/2026-12-kindlekeep-wild.sql, after the raids file): read-only to the app.
game_wild_rules (id = 1, rules jsonb)       -- MIRRORS wildRules() (all of BALANCE.wild); tools/wild-rules.mjs writes it
game_wild_villages (profile_id, slot, rank, week, rebuild_until, beaten, best_stars, pk (profile_id, slot))
  -- slot: bandit | skeleton | raider | bone | citadel | warlord. rank goes up each time it's beaten;
  -- the Warlord keeps rank 1 and `week` is the week it was beaten
game_wild_raids (id uuid pk, profile_id, slot, rank, power, village_seed, week, day, status, seed, sim_version,
  seconds, layout, deck, defenders, tools, deploys, destroyed, fallen, ticks, stars, destruction,
  town_hall_destroyed, gold, gems, xp, cards jsonb, capped, beaten, created_at, finished_at)
  -- one per Wild lands raid; `day` is the profile's day (the gold cap's); only the last 3 keep layout/deck/destroyed

-- game_notifications: the bell. Game events only; the chat never carries one.
-- Kindlekeep's are written by its functions; the board games and the daily
-- challenge write theirs from the app. key makes an event happen once
-- (null keys never collide). Kept 30 days (game_season_check clears older).
game_notifications (
  id uuid pk, profile_id uuid references profiles(id) on delete cascade,
  type text,      -- raid | revenge | shield | season | achievement | wild | match | daily_score | record | daily_result | legacy
  payload jsonb,  -- ids and numbers only (≤ 2 kB); the app writes the words
  key text, read_at timestamptz, created_at,
  unique (profile_id, key)
)
```

**RLS is mandatory on every table**, and the policy is the same one everywhere:

- Signed in (`auth.role() = 'authenticated'`) → full read and write on every row.
- Not signed in → nothing at all.

One policy per table, `for all`, `to authenticated`, `using (true) with check (true)`. RLS is doing one job here: keeping the anon key from reading the database. It is not a per-profile boundary, because there isn't one.

**The one exception is the Kindlekeep tables (`game_profiles`, `game_buildings`, `game_characters`, `game_rewards`, `game_attacks`, `game_battle_rules`, the `game_campaign_*` tables, `game_rivalry_rules`, `game_season_state`, `game_season_results`, `game_achievements`, `game_guards`, `game_guard_types` and the catalogue):** a single `for select to authenticated using (true)` policy and no write policy, so the app can read them but only the game's `security definer` functions can change them. That's what stops a client from writing gold to itself. Those functions are granted to `authenticated` only; the `game__*` helpers are granted to no one. `game_notifications` is not one of them: it has the ordinary `for all to authenticated` policy, because the board games write their lines from the app and every profile marks its own read. A notification is only words; nothing in one is ever paid out.

Storage follows the same rule: the `task-audio` bucket is private (5 MB per file, audio types only) with one `for all to authenticated` policy on `storage.objects` scoped by `bucket_id = 'task-audio'`.

---

## 5. Screens

### Opening splash (`js/splash.js`, phones only)
When the app is opened as the installed home-screen app, or on a touch screen under 820px, a ~1.9s splash plays over the page: "Streak" rises in letter by letter, the accent dot drops in with a small bounce, the streak line draws left to right under the word, then it all fades out. Colours and type come from tokens only (`--bg`, `--text`, `--accent`, `--font-display`), and the last-used theme (`localStorage 'streak.theme'`) is applied before the first paint so dark mode gets a dark splash.
- It plays once per launch, not once per page. The first page stores its start time in sessionStorage (`streak.splash`), and pages opened during the index → profiles → habits redirect continue the same animation with a negative `animation-delay` instead of restarting it.
- A tap (or any key) skips it for the rest of the launch. It doesn't play when `data-motion="system"` is set and reduced motion is on, the same rule as every other animation.
- It hangs off `<html>`, not `<body>`, because `<body>` doesn't exist yet when it runs and is `visibility: hidden` while `[data-booting]`.

### Login (`index.html`)
Email + password via `supabase.auth.signInWithPassword`. Single centered card. Error states are specific ("That password doesn't match this email"), never "Something went wrong". No sign-up link — there is one shared account, created once in the Supabase dashboard.

### Profile picker (`profiles.html`)
Grid of every profile in the app, shown after login. Selecting one sets the active profile and goes straight to Habits. An "Add profile" tile appears here.

### Habits
- Today view: list of the active profile's habits, tap to toggle done.
- Current streak per habit, and an overall current streak used for ranking.
- **Competition board**: every profile ranked by current streak length.
- **Filter bar**: by profile, by habit, by date range.
- **Charts**: completion rate over time; comparison mode (multiple profiles on one chart) vs. solo mode.

### Tasks & Objectives
Two halves on one page, both scoped to the active profile.

**Tasks** — a quick-add input at the top: type a title, press enter, it's on the list. A checkbox completes it, done items strike through and collapse into a "Done today" group at the bottom. Each row shows its due date and a coloured priority dot; overdue dates are red. Filter by all / today / overdue / done.

Each card's actions are icon buttons: mic, **edit** (pencil) and delete (bin). Each has its name in `aria-label` and `title`; three worded buttons would squeeze a phone's title column to about 80px. Edit opens an "Edit task" dialog with title, priority, due date and notes. "Save task" writes all four ("Task saved."); an empty title is refused in the dialog, and clearing the date or notes saves them as empty. Closing the dialog, however it closes, puts focus back on that task's edit button.

**Voice notes** — every task card has a mic button. Tapping it records (MediaRecorder; AAC-in-mp4 preferred because every browser, iPhone Safari included, can play it back, webm as the fallback) with a live timer and bar against the **2-minute cap**, where it stops and saves on its own. "Stop and save" uploads to the `task-audio` bucket and writes a `task_audio` row; "Discard" keeps nothing. A task can carry several.

The players are **folded away by default**, so a task with recordings is still one compact card. A pill in the card's meta line marks that a task has audio ("2 voice notes · 0:20", with a sound-wave mark). One tap or Enter opens the players under the task; another folds them away (`aria-expanded`). Folding a note away while it plays stops it. A task opens on its own right after you record on it, so the new note is right there. Which tasks are open is remembered while you stay on the page, not saved.

Each note is drawn like a chat-app voice message: play/pause, a waveform of thin bars that fills with the accent as it plays, the time under it (total length at rest, the position once it has one), and a speed pill (1× → 1.5× → 2×, remembered for the session in sessionStorage). The waveform is a slider: drag or tap anywhere on it with a finger or the mouse (pointer events, `touch-action: none`), with a round knob at the position; ←/→ move 5 seconds, Home/End jump to the ends. Dragging a note that isn't playing only moves its position. One note plays at a time, and a note you leave keeps its place. Bar heights come from `task_audio.peaks`, decoded with Web Audio when the note is recorded; notes without them are decoded once per visit, and if decoding fails they get even placeholder bars and still play and seek the same. On a phone-width list the note becomes one bubble with time, speed, download and delete on a row under the waveform; every target is at least 44px.

**Download** sits next to delete. It fetches the file with `storage.download()` and names it `<task title> – voice note YYYY-MM-DD HH.MM.<m4a|webm>`, without the characters file systems refuse. On phones it opens the share sheet (`navigator.share` with the file), because a download link does nothing in the home-screen app and "Save to Files" lives there. If the tap's permission ran out during the download (`NotAllowedError`), the file is kept in memory and the toast asks for one more tap. Cancelling the sheet is silent. On computers it is an ordinary download. Deleting a note, a task, or a whole profile removes the files from storage before the rows, and if the files can't be removed the delete stops. Signed URLs are fetched in one batch on load, because iPhone Safari only starts audio inside the tap that asked for it.

**Objectives** — cards, each with a title, a progress ring of current against target, the raw numbers under it ("12 / 30 trades"), and the deadline with days remaining. Editing an objective updates its current value. Achieved objectives move to a collapsed section.

### Planner (`planner.html`)
Scoped to the active profile. Built phone-first.
- **Week strip** at the top: Monday to Sunday, ‹ › to move a week (or swipe sideways on the strip, or ←/→ to walk the days), a "Today" button whenever you're elsewhere. Today is in the accent colour; the open day is filled. Narrow screens show a coloured dot per event and a ring for tasks due; wide screens name the first three events.
- **Day view** below: the open day split into 24 hour rows in its own scroller, opened at the current hour (today), the first event, or 7am. Tapping an empty hour adds an event there (the lower half of an hour starts on the half hour); tapping an event opens it to edit or delete. Overlapping events sit side by side in columns. A line marks the current time on today.
- **Event modal**: title, date, start, end, colour (six keys mapped to the chart series tokens, so both themes work). Moving the start keeps the length; an end of 00:00 means until midnight and is stored as 24:00. Moving an event to another day follows it there.
- **Tasks due that day** are listed above the hours, read-only apart from the tick, which completes the task exactly as on the Tasks page.
- The open day is kept in the URL (`?date=YYYY-MM-DD`), not localStorage.

### Finances
- Month selector at the top; everything below is scoped to that month.
- Add entry: amount, category, date, note.
- Summary: total in, total out, net.
- Charts: expenses by category (doughnut), monthly net across the year (bar).
- Categories are user-editable, each with its own color.

### Trading
The most detailed screen. Trade entry must be **fast and mostly click-based** — the only free-typed fields are numbers and the notes.

Log-trade form fields:
- Date, instrument *(select)*, direction *(long/short toggle)*
- Session *(select)*, setup *(select)*, emotion *(select)*
- Entry, exit, stop, target, size *(numeric)*
- R:R and P&L — auto-calculated from the numbers, manually overridable
- Outcome — derived from P&L
- Notes, optional screenshot URL

Views:
- **Trade table** — sortable, filterable by any of the select fields, with inline edit and delete.
- **Stats strip** — win rate, average R:R, total P&L, best/worst trade, profit factor.
- **Charts** — cumulative equity curve; P&L by day, by month, by year; win rate by setup; win rate by session; P&L distribution by emotion.
- **Rules** — a checklist of the profile's own trading rules, editable, shown alongside the log form as a pre-trade check.

### Wellbeing (`wellbeing.html`)
Not scored and not compared. Logging takes two taps: pick a feeling (the list is `FEELINGS` in `constants.js`, each with an icon, a colour token and a `tone` of `good` or `difficult`), then save. Intensity (1–5) and a note are optional. Entries live in `mood_entries`, and a reflection may follow the save.
- **Today**: a timeline of today's entries with time, feeling, intensity dots and note. Lines wrap on a phone rather than overflowing.
- **This week**: seven days across, four parts of the day down; each block is the strongest feeling logged then. It must fit at 375px with every day label whole.
- **Looking back**: one 7/30/90-day selector drives three views of the same period, with a summary line ("47 entries on 23 days of the last 30"):
  - **Balance**: one split bar of good against difficult feelings, by count, with the percentages and counts under it.
  - **Mood over time**: Chart.js, one point per day at that day's average intensity, coloured by the way the day leaned (whichever tone carried more intensity; a tie is "even"), with a soft fill. Days with nothing logged are gaps, never zeros. The tones are `--tone-good` (teal) and `--tone-difficult` (violet); green and red stay reserved for money.
  - **What comes up most**: plain HTML/CSS bars, not a chart. One row per feeling: emoji and name, a rounded bar in the feeling's colour drawn against the most-felt one, then the count and %. Rows are about 36px, so the block grows with the list.
  - One empty state covers all three, since they're empty together: "Nothing logged in the last 30 days. Log how you feel above." It has a button that focuses the feelings. While loading, each view shows a skeleton of its own shape.
- **Colours** are token references (`var(--series-2)`), never values read once, so a theme switch recolours everything. The one Chart.js chart resolves its colours inside its builder, so the theme observer in `charts.js` redraws it. That observer now also catches the system's own dark/light change.
- **The chart** is created only once its box is visible and has a real size, and destroyed when the period is empty. Chart.js measures its box at creation, and a hidden one gives it 0×0.

### Games (`games.html`)
A grid of four game cards, the daily challenge, and the matches in progress, with finished ones folded into a history. Each card shows the game and either every profile's best score (solo) or the games won between you ("mohamed 7 – 5 aya"), with a "Your turn" badge when a match is waiting on you.

- **Tic-tac-toe and Connect 4** are played against another profile, a move at a time, in `game_matches`, so a game can sit for hours between moves. The board is real buttons, not a canvas: arrows walk it, Enter plays, 1–7 drop in a Connect 4 column. A move is drawn at once, then written only where `move_count` is still the one it was played on; if another device moved first, nothing is overwritten and the board reloads. While it's the other player's move the open board polls every 4 seconds and plays their move in front of you, and their last move plays again when you open the board. Discs fall under gravity with a small bounce. A win pulses the winning line and fires confetti for the winner. Rematch swaps who goes first (`rematch_of`; an existing rematch is opened, never duplicated). Resign asks first, then hands over the win. Several matches can run at once.
- **Your turn, everywhere**: the Games tab of every page carries a dot (with words for screen readers) while any active match has `turn` = you, a raid on your keep is unseen, a revenge is open or a chest waits. `js/turns.js` paints it from the bell's poll (on load, every 30 seconds, when the app comes back, straight after a move). On a phone the nav slides once to show the tab. Every move sends the other player a line in the bell (`notify()` in `notifications.js`, type `match`): "🎯 aya played — your turn in Connect 4", "… started a game of …", "🏁 aya won the Connect 4 match", "… ended in a draw", "… resigned — you win …", "🔁 … wants a rematch". A new line about a match deletes their unread older ones, so a long game leaves one line, not one per move. **Never into `messages`**: the chat is only what people type. A notification that fails never undoes the move.
- **Solo news, in the bell too**: finishing today's round sends the others "🎣 aya scored 1,240 in today's fishing — beat it?" (or "— you scored …" if they've played), keyed so it's sent once; a score that takes someone's record from them sends "👑 aya beat your archery record (980)" (only when the record changes hands). Yesterday's daily result ("🏅 aya won yesterday's daily challenge") is written by the server, in the poll.
- **Spear fishing**: 60 seconds. Tap where to throw, or drag to aim (a dotted guide shows the first part of the path) and let go. The spear flies on a line with a little gravity and water drag, and comes back before the next throw. Big fish are slow and pay 10, striped 25, small and quick 50, gold (rare) 150. A pufferfish costs 40, puffs up, resets the combo and shakes the screen. Fish notice a spear inside their range and, after a short reaction, dart away faster. Catches in a row build a combo (×1.5 per catch, up to ×3); a miss resets it. Bubbles, light rays, kelp, ripples where the spear breaks the surface, splashes, floating scores.
- **Archery**: 10 arrows. Drag back from anywhere to draw, let go to shoot; a longer pull is a stronger shot. The guide shows gravity only, never the wind. Wind (−5 to 5, from the round's seed) pushes every arrow and shows in the HUD as an arrow and a number, and on a flag and streaks in the sky. Targets float across, score by ring (bullseye 50, then 30, 20, 10; small targets ×1.5) and keep the arrows they catch. Balloons pop for 15 (gold 60) and the arrow flies on through them. Hits in a row add 25% each, up to ×2. Several arrows can be in the air; the next is ready 0.45s after the last.
- **Daily challenge**: each day, each solo game has a round built from the seed `streak.daily:<game>:<date>`: the same fish, wind and targets for everyone. One try each. The `game_scores` row is claimed when the round starts, and the unique index refuses a second. Pausing saves the score so far; closing a paused daily round ends it and keeps that score. A round still running reads "Playing now…"; one untouched for 10 minutes counts as it stands. The higher score takes each game (not playing is a forfeit), and whoever takes more of the two wins the day; one each is a tie. "Daily wins" shows each profile's total and a streak counted like a habit streak: back from today once today is decided, otherwise from yesterday.
- **The stage**: every game opens full screen on a fixed layer at `--z-game`, over the page and its modals but under the toasts, so a failed save is still seen. Everything else on the page is `inert` while it's up. The HUD has close, sound and pause; Escape pauses and resumes; the app going to the background pauses. The stage is `touch-action: none`, with no text selection and no callout. The scene runs behind the notch and the home bar; the HUD and the play area clear both.
- **The canvas** is a fixed 400 × 720 world scaled to fit. Fishing pins the water line under the HUD and gives spare height to the seabed; archery gives it to the sky. The backing store is the CSS box × `devicePixelRatio`, measured with `clientWidth` (the stage opens with a scale transform), so it's sharp on an iPhone. Physics runs in fixed 1/120s steps, so a daily round plays the same at 60 Hz and 120 Hz. The seeded generator feeds only what a round is made of; splashes and bubbles use `Math.random`. Archery's targets hold still until the round starts, so time spent on the start panel can't change the round.
- **Colours** are the `--game-*` tokens in `tokens.css`: a sunny reef and a bright meadow in light, dusk in dark. The canvas reads them through `getComputedStyle` and re-reads them when the theme changes, mid-game included. The card art is inline SVG painted with the same tokens.
- **Sound** is synthesised with Web Audio, nothing to download. Off by default, and the choice is remembered on the device (`localStorage 'streak.games.sound'`). The audio context is created and woken inside a tap, as iPhone Safari requires.
- **High scores**: a new personal best, a first score, or beating everyone's best (on a daily round, everyone's score today) gets confetti in the game colours and a fanfare. `fireConfetti` lives in `ui.js`, shared with Habits.

### Kindlekeep (`keep.html`, inside Games)
A base-building strategy game paid for by real life, played between the profiles. Round 1 (built) is the economy, the rewards, the heroes and the base. Round 2 (built) is raids: Clash Royale-style troop cards with an energy bar, against bases that defend themselves. Round 3 (built) is the painted art, the living world and the campaign. Round 4 (built) is the rivalry: revenge, shields, trophies, leagues, seasons, achievements and the bell. Round 5 (built) is the living village: villagers at work, reactions to raids, moods from the habits, Morocco time and weather. Round 6 (built) is defenders: guards and the home hero, eight new heroes, new defences, heroes' specials, and raids that aren't easy. The name is always **Kindlekeep**. It opens from the big card at the top of the Games page; the Games tab stays current while you're in it.

**The rule that matters most: gold only moves through Postgres functions.** Every game table can be read by anyone signed in and written by no one: there is a `for select` policy and no write policy at all. Every change is a `security definer` function in `sql/2026-11-kindlekeep.sql` that checks the rules first. The client never sends an amount. It asks, and shows what came back.

**Rewards from habits and tasks** (`js/rewards.js`, called from Habits, Tasks and the Planner after the tick or completion has been saved):
- `game_claim_habit(profile, habit, date, timezone)`: **50 gold**, only if `habit_entries` really holds that habit, ticked, for the profile's *today*. "Today" is the profile's own timezone, stored in `game_profiles.timezone` the first time it plays, never taken from the call. A past or future date, an unticked habit or someone else's habit pays nothing.
- In the same call: the **daily chest**, the first time every active habit is done today (archived habits don't count), and a **streak chest** for each milestone (3, 7, 14, 30, 60, 100) that the current streak has reached. The streak is the Habits page's one: consecutive days with any tick. Each chest pays once per run of the streak, because its ledger date is the day the run began.
- `game_claim_task(profile, task, timezone)`: **15 gold**, once per task, only if it was marked done in the last hour, and at most 10 a day.
- **Can't be farmed:** every payout is a row in `game_rewards` with `unique (profile_id, source, source_id, date)`. Unticking and ticking again finds the row already there and pays nothing (and nothing is taken back on untick). The whole rule set is exercised against a real Postgres in the round-1 tests; keep it that way when it changes.
- **Daily chest:** 80–150 gold, a 1-in-4 chance of 1–2 gems, and one stack of cards. The rarity is rolled: common 60%, rare 28%, epic 10%, legendary 2%; the cards are for a hero you have or one your town hall has opened (that rarity if there is one, else any). **Streak chest:** 100 + 25 × milestone gold, 2–40 gems, and that milestone's own hero (see "How each hero is found"); a stack of its cards if you have it. A card for a character you don't have unlocks it; the rest, and every card of one you do have, become pieces.
- **How each hero is found** (`UNLOCKS` and `unlockText` in `keep-data.js`, mirrored in `game_character_types.unlock / unlock_at / unlock_key` by `sql/2026-12-kindlekeep-heroes.sql`; `tests/raid-sim.mjs` checks the two match). Starters (every keep): Ember Knight, Reed Archer, Kite Scout, Wall Breaker. Habit streak milestones: 3 days Shield Maiden, 7 Berserker, 14 Fire Mage, 30 Banner Captain, 60 Frost Witch, 100 Paladin (legendary). Chests, by town hall: 1 Quickblade, Lantern Mender, Healer Monk; 2 Fizzbomb, Bone Sniper; 3 Storm Wizard; 4 Sky Rider. Campaign world bosses (level 20, any tier): 1 Shadow Rogue, 2 Oakhorn Ram, 3 Beast Tamer, 4 Boulder Giant, 5 Moss Golem (a trigger on `game_campaign_progress`, `game__campaign_hero`, with a 'hero' line in the bell). The Warlord achievement's chest: Stone Golem. A Gold-league season chest or better: Necromancer. On the server it's one rule in `game__pick_character` (a chest, a prize or the merchant only ever offers a hero you have or one your town hall opened) and `game__unlock_hero` for the rest. Nobody loses a hero they already have, however they got it. Locked heroes are silhouettes on the Heroes sheet with a short line ("7-day streak", "World 1 boss", `unlockShort`) and the whole sentence in their window.
- **On screen:** a "+50 gold" pill (with the SVG coin; the 🪙 emoji is an empty box on older systems), and 4–10 coins that arc from the button you pressed into the **gold counter in the top bar**. The counter counts up as the first coin lands. Chests then open on the **chest screen**: it drops in, wobbles until tapped, shakes, bursts open (the lid flies, rays, sparks, confetti for a new hero), and lays out the gold, gems and cards one by one. Collect closes it. One reward plays at a time; a fast second tick queues behind the first. If the migration hasn't been run, claims are silent.
- **The gold counter** (`js/gold.js`) is on every page's top bar and links to Kindlekeep. It listens for the `kindlekeep:wallet` event, which anything that changes gold dispatches.

**Characters** (`js/keep-data.js`): twenty-four originals, each with a role, a rarity, its own 3D look (`HERO_LOOKS`) and an unlock path (`UNLOCKS`). Their raid stats (health, damage, hit speed, speed and range in tiles, energy cost, targets, flying) are `BALANCE.troops` in `js/keep-balance.js`, which `statsAt` reads:
- common: Ember Knight, Reed Archer, Kite Scout, Wall Breaker (runs at the wall in the way and explodes)
- rare: Quickblade, Fizzbomb, Lantern Mender, Shield Maiden (her shield takes arrows for the troops behind her), Healer Monk (heals, never attacks, walks so traps can hit him), Shadow Rogue (lands unseen for 2s: `stealth`, no defence or guard can target a troop while `hidden`), Berserker (rages below half health: `berserk`), Bone Sniper (crossbow from 6 tiles, defences only)
- epic: Boulder Giant, Storm Wizard, Oakhorn Ram, Fire Mage (fireballs leave burning ground), Beast Tamer (comes with a wolf), Sky Rider (flies over walls; archer towers hit her ×1.5), Banner Captain (`aura`: allies within 3 tiles hit ×1.25), Necromancer (`raise`: anyone who falls within 6 tiles gets up as a skeleton on his side, one every 3s, at most 6 up)
- legendary: Moss Golem, Frost Witch (a shot every 8s freezes a defence for 3s), Stone Golem (breaks into three stonelings), Paladin (a tank whose `aura` heals allies within 2.5 tiles every second)

Every hero has a **raid special** (`BALANCE.abilities`) and a **campaign ability** (`BALANCE.campaign.abilities`; the new heroes reuse an older engine through `as`). `game_character_types` lists all twenty-four. The new specials: Vanish (stealth), Rally (rage round him), Raise the dead (three skeletons), Bloodlust (heals a third, rages), Holy light (heal and half damage), Headshot. Auras are worked out each tick before anyone moves (`boost`), in a fixed order, so the battle stays deterministic. `tests/raid-sim.mjs` checks stealth, the auras, berserk, the raising and that raids with the new heroes replay exactly.

Health and damage grow 10% a level, up to level 5. Leveling costs pieces plus gold (`game_character_levels`, by rarity) through `game_upgrade_character`. Everyone starts with the four starters (a trigger on `game_profiles`, `game__give_starters`). They're drawn on canvas by `drawCharacter` in `keep-art.js`, which the cards, the chest screen, the raid, the campaign and the villagers all share: `anim` ('idle' breathes and blinks, 'walk' swings the legs and bobs, 'attack' winds up and strikes through `phase` 0–1), `facing`, and a `seed` so a crowd doesn't move in step. The **Heroes** sheet is a collection: big portraits in glowing rarity frames (common grey, rare blue, epic purple, legendary gold with a moving shine), the level on a gold badge, its reach (a small ring, melee / short / long with the range in tiles, and what it goes for: `heroReach` in `keep-ranges.js`), the cards bar, an "Upgrade" badge when one is ready, silhouettes for the rest. The detail view breathes, shows stat bars (now, with the next level's gain in green), the hero's raid special and campaign ability, and **Keep home to defend** (`game_set_home_hero`; a 'Home' badge on the card); an upgrade plays a level-up burst (rays, "Level 3!", confetti, a fanfare).

**The base** (`js/keep-scene.js`; buildings in `js/keep-art-buildings.js`, the land in `js/keep-world.js`): a 32 × 32 plot in a 3/4 top-down view (a tile is `TILE` wide and `TILE × TILT` deep; buildings rise toward the top of the screen).
- **The look is painterly cartoon**: every shape filled with a gradient lit from the top-left, outlined in `--keep-outline` (a warm aubergine, never black), brick, stone, plank and tile textures, and soft shadows cast to the bottom-right. Colours are the `--keep-*` tokens (a spring meadow in light, dusk in dark). Titles, buttons and HUD numbers are **Lilita One** (`--font-game`, loaded on keep.html and games.html).
- **Each building type is one object** in `ART` (`keep-art-buildings.js`): `height(level)`, `draw` for the still parts, `live` for what moves (flags, the mine's winding wheel and cart, the cannon's barrel, the mage tower's orb, the archer on its tower), `lights` (windows that glow at night) and `smoke` (chimneys). Every level is visibly bigger and grander: the town hall grows from a thatched longhouse to a castle with a spire.
- **The world round the plot**: a cliff and plateau behind, a river coming over it as a waterfall and running down the right under a bridge, a road up from the south, forests, rocks, flowers, fog at the world's edge. Trees sway, smoke rises, butterflies and birds pass, the village goes about its day (see "Kindlekeep's living village" below), and a tint follows the real time of day in Morocco (dawn, golden hour, night with lit windows and fireflies; `?hour=21` previews a time). The grid shows only while placing or moving a building. Reduced motion holds all of it still.
- **Speed**: the ground is painted once into 256-pixel chunks and buildings and trees into sprites, all cached per zoom bucket (`keep-paint.js`: half-octave steps of device pixels per world pixel). When a pinch crosses into a new bucket, sprites re-render a few per frame and the old ones stand in meanwhile. Only moving parts are drawn every frame. Everything is depth-sorted by its foot, so a villager walks behind a tower and in front of a tree. The backing store is drawn at `devicePixelRatio`.
- **Buildings:** town hall (4 × 4, its level caps every other building's, stores gold, flies the owner's colour, shoots back in a raid), gold mine, vault, guard post (houses guards), archer tower, cannon, watchtower (town hall 2: flyers first, further against them), tar pit (town hall 2: troops on foot at half speed; never knocked down), spike trap (town hall 2), crossbow tower (town hall 3: fast, long range), mage tower (town hall 3), bomb trap (town hall 3: a wide blast), walls (instant, joined to their neighbours; wood at levels 1-2, stone 3-4, iron 5, drawn so). Traps are hidden from anyone scouting. The build bar shows every type, the locked ones with a lock and "TH X".
- **The land** (`BALANCE.land`, mirrored in `game_land_rules`): the plot is 32 × 32; the middle 20 × 20 is open from the start and the rest is covered by 2 × 2 obstacles (bramble, oak groves, pines, mossy rocks, great boulders, stumps and logs; `obstacleItem` in `keep-world.js`, sprites per kind and variant) in three rings round it. Tap one: a popover says what it is and Clear for its price, by kind and ring, or the town hall its ring needs (rings open at town hall 1, 2 and 4). `game_clear_obstacle` charges and opens the tiles at once; a dust cloud and leaves burst where it stood (`scene.puff`). A road stays open through the south of the plot so the village can come and go. While building, a dashed gold line marks the edge of the land this town hall may clear. `game__land_ok` (inside the plot, off every obstacle) is the one rule for where anything may stand, and the scene's `fits` mirrors it. The valley round the plot (river, roads, cliff, forests) was laid out for a 20-tile plot and is stretched onto this one (`S` in `keep-world.js`: the middle stretches, the outside keeps its distance from the edge). Raids don't show obstacles, and the raid camera fits the defender's buildings (`data.focus`), not the whole field.
- **The economy's numbers live in the database:** costs, build times, town-hall requirements, mine rates and capacities in `game_building_levels`; counts per town hall in `game_building_limits`. The client reads the same rows, so it never shows a number the server would refuse. **The count can't be bypassed:** a trigger before every insert into `game_buildings` (`game__limit_check`, `sql/2026-12-kindlekeep-limits.sql`) locks the keep's `game_profiles` row and refuses a building its town hall doesn't allow, and a second town hall, whatever inserts it (a game function, a future one, a script); a type with no limit rows (the habit buildings) isn't counted. That file also fixed the data once: buildings stacked on a tile of their own kind, then anything over its limit (newest first), removed with every level's cost paid back. In the app, buildings a call returns are merged into the list by id (`mergeBuildings`), never pushed: a push counted a building twice when the keep was re-read while it was being built ("Watchtower 3/2"). Re-running the migration upserts them, which is how to rebalance. **Combat numbers** (health, damage, range) are `BALANCE.buildings`, and the building sheets show those; the old `hitpoints`/`damage`/`range` columns are no longer read.
- **The village's own buildings** (the Village tab; one shared cottage body in `keep-art-buildings.js` that grows in three looks: wood and straw, stone and tile, stone with slate, a banner and gold trim): **houses** (room for villagers: the catalogue's `capacity`, which the village adds to its headcount, up to `BALANCE.village.villagers.max`; villagers sleep in them at night), the **bakery** (an oven that glows, chimney smoke, a baker who carries loaves to the square), the **blacksmith** (a forge under a lean-to, sparks off the anvil; the smith works there instead of at the old forge, and every upgrade costs `BALANCE.keep.blacksmith.discount`% less by its level, server-side in `game_upgrade` and `game_upgrade_many`) and the **builder's hut** (timber and a ladder; builders rest there, and its sheet hires the 3rd and 4th builder for `BALANCE.keep.builders.gems`). Also the **farm field** (crop rows that grow a stage a day from the day it was sown, round and round: `growth` in the scene's options; a fence and a scarecrow as it grows; farmers tend it; not in raids), the **market** (striped stalls; a merchant sells, villagers shop now and then and on Fridays, market day, most of the time: `BALANCE.village.market`), the **tavern** (barrels, a mug sign; from `BALANCE.village.evening.from` until night most grown-ups gather there, with music notes) and the **hero hall** (Army tab, 3 × 3: columns, banners, a gilded shield; your heroes wait outside it, the one kept home on a gold ring, and its sheet opens the Heroes). They can be raided like any building (health in `BALANCE.buildings`) except the farm. `?weekday=5` previews a Friday.
- **Three looks per building**: the cottages and the town hall draw their own; the defences, the gold mine and the vault are dressed round their foot by stage (`stageFor` / `DRESSED` in `keep-art-buildings.js`, by thirds of the type's levels): wooden stakes and a crate, then a paved stone apron and a lantern (lit at night), then gold-edged paving and two banners, drawn into the same sprite as the building.
- **Construction**: a site shows its scaffolding, timer and builders hammering, with dust rising from its foot (`siteDust`, nothing kept between frames). When it finishes (a timer running out, or Finish now) the scene throws a party over it (`scene.celebrate`: a dust ring, confetti, sparkles and "Level N!" rising), with a fanfare if sound is on.
- **Building:** two builders to start (`game_profiles.builders`; up to four, hired at a builder's hut with `game_hire_builder`), so that many timed builds or upgrades at once. A new building is a construction site until it's done. Countdowns show over the building and in its sheet. Finished builds settle lazily: `game__settle` runs at the start of every game function, and the client applies the same rule (`levelNow`) in between. "Finish now" costs one gem per started ten minutes.
- **Gold mines** fill at their hourly rate up to their own capacity. Tap one to collect. Collecting stops at storage (the town hall's store plus finished vaults), and what doesn't fit stays in the mine. Rewards ignore storage: real life always pays in full.
- **Gestures**, all inside the canvas (`touch-action: none`):
  - one finger pans, with momentum; two fingers always pinch-zoom and pan the map (never the building under them); the wheel or trackpad zooms around the pointer; arrow keys pan and + / − zoom
  - tap a building to open its sheet (a defence's range shows on the ground)
  - drag a selected building (or its sheet's Move): it lifts off as a ghost and follows the finger, green where it fits and red where it doesn't, using the same rule as `game__fits`; ✓ puts it down (`game_move`)
  - dragging any ghost near the edge of the screen scrolls the map that way (`edgeScroll`), faster the closer it gets; the HUD and the toolbar count as the edges
  - only the pointer type that started a gesture can move it
- **The build bar** (the Build tab is a mode, not a sheet): category tabs (Defense, Resources, Village, Army, Decor; an empty one isn't shown; `BUILD_CATEGORIES` in `keep-data.js`), then one row of cards (icon, name, price, count or a lock) about 150px tall, with the map free to pan and pinch above it. A tap opens a small popover (cost, time, count, and for defences range, damage and what they hit) with Build; dragging a card up onto the map starts placing it under the finger. While something is placed, moved or selected, the bar and the tab bar slide away (`data-chrome` on `#keep`) and a floating toolbar shows what, the total cost and ✕ / ✓.
- **Placing in bulk**: anything that goes up at once (walls, traps) is placed again and again before ✓: tap to add a copy, tap one to take it away; from a wall that stands clear, a drag draws a line of walls (every tile the finger passes). ✓ sends them all to `game_build_many` (all or nothing). The scene's `edit` holds every ghost and checks each against the buildings and the others.
- **Move** in the bar: any building lifts off as a ghost with a tap or a drag (no sheet first), ✓ puts it down; Move on a building's sheet does the same for one. The grid shows the whole time the build bar is open.
- **Stone paths** (`path`, 1 × 1, at once, 5 gold, under Decor): drawn flat on the ground under everything that stands (`FLAT` in `keep-art-buildings.js`), flagstones that run on into a neighbouring path (four join bits), and placed like walls (tap, or drag from one to draw a line; `PAINTABLE` in `keep-data.js`). Villagers plan their walks with a Dijkstra on the grid where a step on a path costs less (`BALANCE.village.paths`), so they go out of their way to use paths, and walk quicker on them. Paths take no part in raids: `game_building_types.in_raids` is false for them and a trigger (`game__raid_layout`) leaves them out of every raid's snapshot, so the server's destruction % and the battle's count the same buildings. Anything new that shouldn't be in raids (decorations) gets `in_raids = false` the same way.
- **Selecting**: Select in the bar, or a long press on the map in build mode, starts select mode: drag a box round buildings, or tap them in and out; each gets a glowing ring and the toolbar counts them. Dragging one moves them all, keeping their shape (`game_move_many` checks the layout they end up in, so a row can slide along itself). A selection of instant upgrades (walls) has "Upgrade all" with the total (`game_upgrade_many`).
- **Ranges** (`keep-ranges.js`, drawn on the scene's canvas under the buildings): the selected defence's reach, every defence's at once with **Ranges** in the bar (each fill is faint, so overlaps look darker and gaps stay clear), the reach of a defence being placed or moved (it follows the finger), a guard post's (where its guards run out) and a trap's blast. Measured as the raid does: a defence reaches its range past half its footprint.
- **Camera** (`fit()` in keep-scene.js; numbers in `CAM`): **adaptive framing**: the keep opens framed on what's built (`hooks.bounds`, the buildings' tiles), sized to the real screen minus the HUD and the tab bar (`hooks.insets`): a small village fills the screen, a big one is framed with a margin, `CAM.keepCloser` (1.2×) closer than "just fits" so villagers and the cats show, and on a phone never wider than `CAM.phoneTiles` (11) across. It zooms from the whole world down to a person filling about a third of the screen (`CAM.keepMax`), with momentum; **double-tap** open ground to fly in there, again to fly back out. `flyTo(tx, ty, s)` moves the centre and the zoom together, eased. **Tapping a cat** flies in on it for a moment (following it if it walks) while its name bubble shows, then back (`life.tapFocus`, `lookCloser`); any touch keeps the camera where the player puts it. **The zoom is remembered per screen** (keep, raids) in `profiles.view_prefs` as a share of that screen's fitted zoom, so it suits any device (`sql/2026-12-view-prefs.sql`; before it runs nothing is saved). Previously: on a phone it opened about 11 tiles across. It roams the painted world but never past its edge, and never zooms out further than the world fills the screen. Selecting a building only glides the camera (ease in-out, 320ms) if the sheet or the tab bar would cover the building, so it never jumps out from under the finger.
- **Scouting** (the first step of Attack) shows the other profile's keep read-only, traps hidden, with a "Back to mine" banner. A profile's keep is created the first time it opens Kindlekeep or earns a reward: town hall 1 in the middle of the plot (14, 14), its land laid out, 500 gold, 20 gems, the four starter heroes, and free starter defences (`game__starter_defenses`, once per keep): an archer tower, a cannon, a guard post with three spearmen and a ring of 36 walls round them. The defenders migration gave existing keeps whatever of those they lacked.

**The page** is a full-screen game, not a scrolling page:
- no top bar; the world fills the screen and the HUD floats over it (back to Games, title, gold against storage, gems, free builders). Gold that goes up bounces the counter and counts up to it
- a floating tab bar of chunky buttons (Keep, Build, Heroes, Campaign, Attack, Log), the build bar, and bottom sheets that scroll inside themselves. Primary buttons are game buttons with a pressed-down depth (`.btn-game` and its blue, gold and red kinds; inside the keep `.btn--primary` takes the same look)
- no page scroll or zoom: the page's own pinch is blocked with `gesturestart`
- safe areas on every edge; toasts drop in under the HUD so they never cover the tabs
- both themes, and a theme switch repaints the canvas live
- the first visit opens the build bar with a welcome line

### Kindlekeep in 3D (round 1 of 3: the keep)

The keep (and scouting another keep) is drawn in real 3D with Three.js, and so are raids and their replays (round 2, below); the campaign is still the painted 2D (round 3 will move it, on the same stage and characters). `?2d=1` shows the painted keep and painted raids. **Loading:** the page asks for Three.js and every model the moment it opens (`prefetch3d()`, before its own data), all at once; each model's bytes download alongside Three.js, not after it. Until the 3D keep is ready a loading screen shows ("Building your keep…" with a bar from `loadProgress()`), never the painted keep (which used to show for a few seconds, then switch). The keep appears as soon as its buildings are ready; the villagers walk in when their models are. Rebuilding the stage (back from a raid or the campaign, High/Low) is a blank moment, not the painted keep. Only if 3D fails (no WebGL, offline) or takes longer than 25 s is the painted keep drawn: 3D is never required.

- **One scene, two canvases.** `keep-scene.js` is still the brain: the camera state (`ox`, `oy`, `s`), every gesture, placing, moving, selecting, ranges, taps, and the village's logic. With `hooks.three` (the keep page) it adds a WebGL canvas *under* its own: the 3D world is drawn there, and its own canvas stays on top, transparent, for what reads as UI: build timers, coin bubbles, speech bubbles, notes and hearts, "Level 2!", the selection box. HTML (HUD, build bar, sheets, popovers) sits over both, unchanged.
- **The camera is the 2D camera.** Orthographic, looking down at asin(`TILT`) ≈ 51°: exactly the squash the painted keep used, so a tile on the ground lands on the same pixels in both. `stage.sync(cam, css)` sets it from the 2D state every frame; pinch, pan, inertia, the clamp to the world, `lookAt`, `reveal`, `screenOf` and every tile under a finger need nothing new. 3D units are tiles: X east, Z south (down the screen), Y up; a 2D world point (x, y) is X = x / `TILE`, Z = y / (`TILE` × `TILT`) (`toX`, `toZ`, `groundOf`).
- **The stage** (`keep-3d.js`, reused by every 3D screen): `loadThree()` (one copy of Three.js: the core and every add-on from jsDelivr's `+esm` builds of one pinned version, which all import the core from the same URL, so no import map), `createStage(canvas, lib, { quality })`, `loadModel(file)` (cached), `sync`, `setTime(hour, overcast)` (sun, sky, fog by the hour: pink dawn, orange sunrise, day, golden hour, pink dusk, then a bright moonlit night: a cool blue sky light carries it, the moon is a soft key light with light shadows, and lamps, windows and the guards' torches glow warm. How dark the night gets is one number, `BALANCE.village.night.strength` (0 is noon, 1 is black; 0.4 keeps about 80% of noon's brightness, and it must never go under 60%)), `setWeather('snow' | null)` (flakes round the view; it can do rain streaks too, but the keep never rains), `render`, `stats()`, `dispose()`.
- **Assets**: the KayKit packs (CC0, by Kay Lousberg) are unzipped into `art-packs/`, which is git-ignored. `node tools/pack-3d.mjs` packs only what's used into `assets/3d/game/`: `kit.glb` (every building, wall, tree, rock and prop, one node per model, all on the pack's one texture and one material; colour variants (`VARIANTS`: `building_home_A_red`…) are the blue model's meshes with only their own UVs, so a colour costs a UV array), `gear.glb` (what people hold: bows, crossbows, staffs, wands, swords, daggers, axes, four kinds of shield, spellbooks, smoke bombs, and the Skeletons pack's axe, blade, crossbow, staff and shields; geometry only, each piece wears the material of the character whose texture it's painted on, so no texture loads twice: `cast.gear(key)`), `anims.glb` (the clips, on the 23-bone Medium rig, without the mannequins the packs ship them with: walks, runs, one- and two-handed and dual-wield attacks, punches, bows, crossbows, spells), the six Adventurers characters and the four Skeletons (Warrior, Mage, Rogue, Minion: same rig, so every clip plays on them). To use another model or clip: add it to the packer's lists, re-run, commit `assets/3d/game`. Asset URLs carry the module's `?v=` (bump-version), so a new version fetches them afresh. The in-game help credits the packs.
- **The valley** (`keep-world3d.js`) is built once from `worldLayout()` (keep-world.js), so the river, roads, cliff and forests are where the painted keep had them: a heightfield ground (grass colour by noise, the plateau behind the cliff, the river's bed) with water planes and the waterfall, roads as ribbons, the bridge, mountains along the back; trees, rocks, tufts and flowers instanced (one draw call a kind). Obstacles are kit clumps by kind, instanced, rebuilt only when the list changes.
- **Buildings** (`keep-buildings3d.js`): `STAGES[type]` lists each type's parts per stage (the thirds of its levels, `stageOf`): kit models placed in tiles from the footprint's middle (`'fit'` fills the footprint), or a function that builds something by hand (the mosque, the fountain, lamps, benches, flower beds, the tar pit, the mage tower's orb). A part can also be an object `{ key, x, z, size, turn, tall, hide, perch }`: `hide` leaves nodes off (a kit tower's roof, `ROOF`), `perch` marks where its defender stands. **Only the defences are towers**, and they're roofless so their defender is in plain view: archer tower (blue, an archer with a bow), crossbow tower (red, squat, a crossbowman), mage tower (green, a mage with a staff under a floating orb with a spinning ring), watchtower (a wooden lookout on four legs with a ladder and a pennant, a hooded lookout), cannon (a low stone bastion with a gun on a wooden carriage: `userData.turret` turns, `userData.barrel` kicks back). `perches()` lists where defenders stand; `aim(id, x, z)` / `fire(id, x, z)` turn and fire the cannon. **The town hall** is the biggest thing in the keep and has a look for every level (a type whose `STAGES` has one entry per level is drawn by level, not by thirds, and rebuilt on each): the castle grows larger and taller each level, gains roofed turrets at the front (2), at all four corners (3), bigger ones (4), then side turrets too (5), and its banners grow from one red pennant on the roof to gold banners on every turret. `banner(x, z, colour, on, k)` is a pole and a waving cloth in a palette colour, standing on the ground, on the keep's roof (`'top'`: the `main` part's height) or on the turret at the same spot (`'turret'`). **Everything else looks like what it is, never a tower**, each type with its own roof colour: cottages for houses (home A, then B, then B with a well; each house picks blue, red, green or yellow from its id: `{c}` in a part's key), the bakery (a yellow cottage and a brick oven with a glowing mouth), the blacksmith (the red forge and an anvil), the gold mine (the mine and a cart of gold on its rails), the vault (a stone treasury filling its plot: corner pillars, a red hipped roof with a gold ridge and a gold coin on its front, an arched iron door studded with gold between two gold banners, open chests of gold, gold piles and a stack of gold bars), the guard post (a guard camp: red-and-cream striped army tents with door flaps and pennants, a weapon rack, painted shields on a stand, a brazier whose fire glows at night (a part's `userData.glow`), a log bench, a palisade corner at stage 3), the market (the kit's market at the back and stalls in front with striped awnings and goods: fruit, bread, bolts of cloth; `stall()`; `stripedCone` makes the striped canvas, once a colour pair), the tavern (green; a stable with hay at stage 3), the hero hall (red barracks), the builder's hut (the sawmill), the farm (tilled rows of crops that grow taller by stage, a fence, a scarecrow, then a small windmill), the library (a columned hall with a slate pediment), the mosque, the training ground (the red archery range), the scribe's desk. Chimneys smoke (a part's `userData.smoke`: three puffs on a loop, one material per phase). New buildings rise through the pack's build stages A–C by progress; upgrades stand in scaffolding. One object per building id, rebuilt only when its signature (type, stage, build phase, size) changes. Walls join up by themselves and are instanced (one draw call a kind): a segment from each wall tile to its east and south neighbours (the humbler kind where two kinds meet), and a post wherever the run isn't straight through (corners, T-junctions, crossings, ends, a wall alone). Every wall of a kind is the same model, and wood is as tall and solid as stone: wood (levels 1-2) is a palisade of two staggered rows of pointed logs bound by two beams, with thick log posts (logs sit at quarter-tile steps from the tile centres, so a long run has no seam); stone (3-4) is the kit's wall about a person's height and half a tile thick, with small round turrets (the kit's tower base) at its posts; iron (5) is the same stone tinted steel (instance colour). Every number is `WALL` in keep-buildings3d.js. Stone paths are four flagstones a tile in three stone tones on a bed of earth, instanced. **Nothing reaches past its footprint:** once a building's model is made it's measured, and one wider than its tiles is scaled down as a whole until it fits (`build()` in keep-buildings3d.js), so buildings that don't overlap on the grid never overlap in 3D; the watchtower's lookout is kept low, since a tall thing covers whatever stands behind it on screen. **No overlap is ever saved:** `sql/2026-12-kindlekeep-overlaps.sql` moved any overlapping buildings (newest first) to the nearest spot where they fit, and a deferred constraint trigger (`game__overlap_check`) refuses, at the end of any transaction, a building whose footprint overlaps another's, so `game_move_many` can still slide a row along itself. The app warns in the console if it ever loads an overlap (`warnOverlaps`). **No blank buildings:** every key in `STAGES` is checked against the kit when the layer starts, and a missing model (or a type with no look) is drawn as a stand-in (`standIn`: a little stone house with a red roof, sized to the footprint) with one console warning naming what's missing. The packer strips `_blue` only from buildings (the blue one is the plain key); props keep their names (`flag_blue`), which once left every blue flag, and the Banner decoration, blank. Flags are hand-built `banner()`s, not the kit's tiny pennants. No square pads under buildings: each sits on a patch shaped to its footprint (a rounded square whose edge fades into the grass, from one 64-pixel mask painted once) of packed earth, or of stone under the town hall, the defences and the grand buildings (`STONE_GROUND`), plus a soft dark contact shadow round its foot (a second mask); decorations, traps and the farm have none (`NO_GROUND`). Both are instanced. Ghosts are see-through copies on a green or red footprint, one per edit item, kept while dragged. Ranges are rings and a faint disc on the ground; selected buildings a gold ring. At night lit buildings and lamps get an additive glow.
- **Every hero has its own look** (`HERO_LOOKS` in keep-actors.js, `cast.hero(key, height)`): a body (Adventurers or Skeletons), the parts it leaves off (`hide`: helmets, visors, hats, capes, hoods, a Skeleton's rigid helmet on its head bone too), what it holds in each hand, a tint over the body's texture and a size, plus the clips it fights with (`attack`, `shot`, `idle`). Guards and what heroes call up (mosslings, stonelings, skeletons) are in it too. The Skeleton bodies load only when a hero needs one (`cast.need(bodiesFor(keys))`: a raid asks for its deck's before it starts, the hero hall on first use); their glowing eyes keep their own material (templates merge into one group per material).
- **Portraits** (`keep-portraits.js`): every hero's (and guard's) portrait is its real 3D model in its stance, holding its weapons, rendered once by a small offscreen renderer (224 × 224, transparent) and kept as an ImageBitmap, plus a PNG in IndexedDB (`streak-keep-portraits`, keyed by `PORTRAIT_VERSION`: bump it when HERO_LOOKS or the framing change). `characterCanvas` (keep-art.js) draws the picture wherever a hero appears (Heroes sheet, troop picker, raid cards and specials, chest screen, merchant, campaign hero) and swaps it in when it arrives; until then, or where 3D can't run, the painted drawing stays. Silhouettes are the same picture filled dark (`source-in` over the whole canvas). Only the keep page renders (`enablePortraits`, with Three.js it loads anyway; the rest are warmed 6s after it opens); other pages read IndexedDB. The renderer and its GL context are given back 2s after the queue empties. `toBlob` (into IndexedDB, once a version) is the one place a canvas is encoded.
- **The hero window** turns the hero's model in 3D (`heroViewer`: its idle, its attack every 4.5s, a drag spins it) over the still picture; its own renderer, given back when the window closes or another hero opens. A locked hero stays a silhouette with "How to unlock".
- **People** (`keep-actors.js`, reused by raids and the campaign): a character's parts are merged into one skinned mesh per look (one draw call a person); `cast.person(look)` gives an actor with `play(clip, fade)` (AnimationMixer cross-fades), `update(dt, speed, yaw)`, `place(x, z, y)` and `hold(object, 'r' | 'l')` (something in a hand: it hangs on the rig's hand slot and follows every clip). How tall everyone stands is `SIZES` in keep-actors.js: a cottage is about 1.9 tiles to its roof, so a grown-up villager is about half that (0.92-1.02), a kid 70% of that, a guard 1.0, a hero 1.05, a tower's defender 0.85 (inside its battlements). `SHRINK` draws some parts smaller than the pack made them (the mage's hat at 65%, scaled round its brim so it stays on the head). Whoever carries a torch in `keep-life.js` (`item === 'torch'`) holds a flickering one, with a warm glow. Walks and runs play at the rate their feet were animated for: each clip's natural speed is measured once from a planted foot, so feet don't slide. Actors turn gradually. Villagers are picked from their name: a body, its helmets, hats and capes left off, one of seven dyes. **Animals** are low-poly figures with a diagonal-pair walk, sit and curl: the dog, the goat, the horse and the chickens from boxes, and **Rio and Leah as low-poly cats** (`createCat`) with real cat proportions: short legs (a third of its height), a long low body, a round head with pointed ears, a long thin tail of seven joints; about 0.21 tiles to the ear tips, under a villager's knee. Plain cat eyes: small, dark and round with a tiny white catch-light (`catEye`, `catGlint`; never glowing). Rio is black with a white chest patch and white paw tips; Leah white with orange ears, an orange patch on her back and an orange tail. `CAT_SCALE` (1.3) puts the ear tips at a villager's knee. The rig pivots the body at the hips and makes every leg as long as it needs to reach the ground, so feet stay planted; poses blend (`setPose(pose, k)`, `POSES`): walk and trot (legs in diagonal pairs, the stride timed to the ground covered: a planted foot sweeps 2·leg·tan(swing), the moving foot lifted), sit (hind legs folded under, tail round the feet), groom (a raised paw, little licks), stretch (front down, rump up), curl (a round loaf, legs tucked, head on the paws, tail wrapped round), crouch, leap (`k` through the air, nose up rising, down falling) and land. `.playwright-mcp/cats.html` (dev only) renders every pose with a knee-high post for scale. Their geometry is made once and shared.
- **The village** (`keep-village3d.js`) draws what `keep-life.js` runs: `life.scene3d()` hands over the pool, cats, pets, chickens and the heroes' spots; `life.collect` is still called every frame to step it (its 2D draw list is thrown away), so every routine, raid reaction, tap and speech bubble works as before. Each person's clip comes from its `anim` and `doing` (`clipFor`); people and animals off screen aren't animated. Guards carry their weapons (`GUARD_GEAR`: sword and shield, or a bow) and the heroes theirs (`BODY_GEAR`). **Defenders** (`DEFENDERS`): one on every defence's perch, holding its weapon; in the keep they keep watch: they face out, away from the town hall's middle (`buildings.hall`; where attackers come from), and look slowly round, a smooth sweep of `LOOK` (0.7 rad) either side, each on its own rhythm, now and then raising the weapon on a narrower arc. The cannon sweeps the same way. Raids (round 2) drive them through `keep.defend` (keep-world3d.js): `aim(id, x, z)` turns a defence and its defender toward a point for a few seconds, `fire(id, x, z)` shoots (the defender's shot clip and an arrow, bolt or spell in an arc; the cannon kicks back and its ball flies). Shots are pooled (24). `?debug=1` reaches it as `window.__three.keep.defend`.
- **iPhone memory and speed**: pixel ratio at most 2 (Low 1), one shadow map (2048, 1024 on a phone, none on Low) fitted to the view, instancing for everything repeated, one material for every kit model, a merged mesh per person. Rendering stops when the tab is hidden; leaving the page, a raid or the campaign on top (`suspend`), or a High/Low change disposes the whole stage (every geometry, material, texture, the GL context: `disposeTree`) and builds it again on return. Graphics Low: no shadows, no antialiasing, lower resolution, a third of the tufts, no flowers, half the villagers. The debug overlay (`?debug=1`) adds `3d calls / tris / geo / tex` and `people / animals`; geometries and textures must stay flat over ten minutes (`soak3d.mjs` in the test harness).
- **Raids in 3D** (round 2, `keep-raid3d.js`): the raid screen's scene is the keep's (`createBaseScene` with `three`), so the defender's keep, its valley and its village are the same 3D; `hooks.onThree` / `offThree` / `before3d` let the raid add its own layer to the stage. Every frame it reads the battle's state (interpolated between ticks, never changing it): each troop and guard is a pooled KayKit actor with its weapons (`GEAR` by body), playing what it's doing (running, a chop, a bow drawn and loosed, a spell, a hit, `Death_A` then sinking away); giants and golems are bigger, tinted bodies (`LOOK`), wolves the low-poly dog, the battering ram and the catapult built by hand. Everyone on the field is drawn `RAID_SCALE` (1.3) bigger, since a raid is seen from further out. The battle's projectiles are pooled meshes by kind (arrows and bolts from the gear pointing along their flight, balls, bombs and boulders in an arc, glowing spells); a defence that shoots has its defender (or the cannon) loose it (`defend.fire(id, x, z, quiet)`: the defender's clip, the battle's own shot). Buildings that fall become rubble (`rubble()` in keep-buildings3d.js, fallen walls are gone). The drop zone lies on the ground under the buildings: one small canvas texture (8 pixels a tile), faint white where troops may land and red hatching round every building, brighter while a card is picked. Caps: 70 people, 90 shots, 24 fallen; everything goes back on `offThree`. The 2D overlay keeps health bars, numbers, effects and the aim.
- **Visible damage** (raids in 3D): every building shows how hurt it is (`damage()` in keep-raid3d.js, from the battle's `hp`): cracks on its front under 75%, more under 50% and 30%; smoke off its top under 55%; flames under 35%. Fixed sprite pools (40 cracks, 70 smoke, 50 flames, 90 dust), each sprite with its own material, nothing made per frame; Low draws fewer puffs and flames. A building that falls sinks and tips into the ground for 0.7s behind a dust cloud (`collapse()` in keep-buildings3d.js), then stays rubble until the raid ends. The castle drops a corner tower each time its health passes another 1/(n+1) (`towersFall`, front towers first, their flags with them), and when it falls its flag tips over first: 1.5s in all, the raid in slow motion (×0.28 for 1.4s) and a big shake. keep-buildings3d tells the raid through `data.battle.fell(x, z, size, kind)` for the dust. **Measured** in WebKit at 390×844, ten raids in a row (drops, a spell, a retreat, back to the keep), back on the keep after each: 2.7-2.9 MP of canvas pixels, 38 textures, 174-192 geometries (the village moves), the raid layer and every flying coin gone; on Low, four raids at 1.0 MP, 30 textures, 134 geometries. Hitting a gold mine, the vault or the castle bursts coins (DOM, pooled, at most 24 in flight, none under reduced motion) that fly to the **loot counter** under the score: gold taken so far, a preview from `BALANCE.loot` (the vault share by % destroyed plus half of each fallen mine's stock); the server's number is the one on the results.
- **Round 3** reuses `keep-3d.js` (a stage on the campaign canvas), `keep-actors.js` (troops and the Gloom: the Skeletons pack is in `art-packs/`, and its combat clips go in a second animations file) and `keep-buildings3d.js` (the defender's base), keeping its sim (`keep-td.js`) exactly as it is.

### Kindlekeep raids (round 2)

**Starting a raid.** Attack → the Rival tab (the Wild lands tab is the computer villages, below) → scout the profile to raid → their keep in scout view, with a bar under it: up to how much gold there is to take (the server's loot rule, worked out ahead for show), the gold in their vault, and your raid tickets → **Pick troops**: up to 8 of your heroes, in the order they'll come round (the first four start in hand; the last deck is remembered on the device, a convenience only) → "Raid aya".
- Before anything is spent, the app reads `game_battle_rules` and compares it with its own `BALANCE` (`rulesMatch`). If they differ it asks for a reload, so a stale page never wastes a raid.
- `game_attack_start(attacker, defender, deck)` refuses your own keep, a keep that doesn't exist, heroes you don't own, a repeated hero or a deck outside 1–8; **a raid ticket** (see below; abandoned raids still spent theirs); and **one raider at a time**: it locks the defender's `game_profiles` row and refuses while someone else's raid on them is active (younger than `attack_minutes`). It abandons your own unfinished raid, settles finished builds, snapshots the defender's finished buildings (construction sites aren't in it) with each mine's waiting gold, and picks the seed. The client never picks the seed or the layout.

**The battle** (`js/keep-sim.js`, pure logic, no DOM). Deterministic, so the same seed, layout, deck and drops always give the same battle: fixed 20 ticks a second; one seeded mulberry32; only + − × ÷ and `Math.sqrt` (engines may round sin/cos/pow differently); energy in whole thousandths as on the server; every list walked in a fixed order. **Keep it that way when changing it.**
- **How long: by the village raided** (round 3 of the raids). `raidSeconds(layout)` in keep-balance.js: `duration.min` (3:00) + `perTownHall` (15s) a town hall level above 1 + `perBuilding` (2s) for every building past `freeBuildings` (12) that counts toward the % (walls, traps and tar pits don't), rounded down to `step` (15s), never over `max` (5:00). A small keep is 3:00, a town hall 3 about 3:30, a full town hall 5 4:15-4:30, the strongest Wild lands strongholds 5:00. The sim works it out from the snapshot it's given (`createBattle` → `battleRules(serverRules(), seconds)`), and the server does the same sum (`game__raid_seconds(layout, rules)`, kept on the raid as `game_attacks.seconds`), so a raid's length can't be argued with. The scout bar and the troop picker show it ("⏱ Raid time: 4:00", `raidTimeOf`: finished buildings that are in raids). In the last 30 seconds the clock turns red and pulses, a horn sounds and "Last 30 seconds!" is shouted, and the music speeds up. Energy starts at 5 of 11 and refills 0.2 a second (0.22 before raids grew longer), then 0.4 a second in the raid's last minute (`lastMinute`; the server replays it piecewise from `last_minute` seconds before that raid's end), so a raid comes in waves and ends in a push. Four cards in hand plus the next one; a played card goes to the back of the queue. The hand keeps its slots: the new card lands where the played one was.
- **Cards** carry the hero's 3D portrait. Short of energy, the portrait dims a little and says "needs 4 · in 6s" (at the current refill rate), and a bar along the bottom fills toward affordable, gold when it's there.
- **Dropping troops:** drag a card onto the grass, or tap a card and then the map, anywhere on the field at least `noDrop` (2) tiles from every building (hidden traps don't count, or the red would give them away; fallen buildings still do, as the server checks against the snapshot). That area is shaded red, brighter while a card is picked; a drop in it is refused with a reason, and the preview is green or red, with the hero's reach round it. Press and hold a card to see that reach in the middle of the map before dropping anything. Keyboard: 1–4 picks a card, the arrows aim, Enter drops, Escape puts it back.
- **Troops act by role** (`targets`): whatever is nearest, defences first (giant, golems, quickblade), the wall in the way (ram, wall breaker: the first wall on the walk to the nearest building, or the building once nothing is in the way), or allies (the mender and the monk heal). Flyers go over walls. **Round 2 of the raids:** troops with `taunt` (knight, giant, both golems, shield maiden, battering ram) draw fire: every defence shoots a tank in reach before anything else (after a watchtower's flyers). A ranged troop within `escortRadius` of a tank heading the same way marches no faster than it, so it stays behind. A wall allies are already hitting costs `breachDiscount` less per ally on the path (up to `breachDiscountMax`), so troops converge on one breach and break through together. Heroes grow `levelGrowth` (18%) a level in raids (`raidGrowth()`; the campaign keeps its 10%).
- **Targeting and movement** (the round-6 fix): troops on foot pick their target by **walking distance**, a Dijkstra search on the tile grid with several goals (a step costs 10, 14 diagonally; entering a wall costs `wallPathCost` plus `wallHpCost` per point of its health, so the weakest wall is the way in; a building `buildingPathCost`), not as the crow flies. A goal tile is one whose centre has the target inside the troop's **own range**, so archers stop at 3.5 tiles, not at the wall; past the end of a path they walk straight at the target until in range. Every troop on the move re-plans every `repathSeconds` (0.5s), re-picks when its target falls, and a **watchdog** gives any troop idle for `idleSeconds` (1s) while targets remain a new one. Troops that fight anything (`targets: 'any'`) turn on a guard within `engage` tiles first.
- **Defences shoot by themselves:** the town hall, the archer tower (one target, ground and air), the cannon (hits hard, ground only), the mage tower (splash), the crossbow (fast, far), the watchtower (flyers first, `airRange` further). A frozen defence holds fire. Traps are invisible until a troop on foot steps near one. Tar slows troops on foot. Tap a defence to see its range.
- **Guards defend** (`BALANCE.guards`): each guard on duty stands by its post and runs at a raider within `aggro` tiles of it, chases no further than `leash`, then walks back; archer guards stand on the wall nearest their post and shoot. A hero kept home fights the same way by the town hall with its own raid stats. Guards that fall are sent to the server (`p_fallen`) and deleted: train them again.
- **Specials** (`BALANCE.abilities`): ready `charge` seconds after its card is first played (the wall breaker's at once), then again `abilityCooldown()` after each use (the charge time, at least 8s), on that hero's oldest troop still up. Each hero's button is in the kit's Abilities group (below) once it lands. They're recorded in the drops as `{ card, ability: true, tick }`, replayed exactly, and checked by the server (played first, charged, then the cooldown).
- **Spells, siege and Charge!** (`BALANCE.spells`, `.siege`, `.charge`; `toolsFor(th)`): what the attacker's town hall brings, snapshotted when the raid starts (`game_attacks.tools = { th }`, a trigger fills it). Spells cost no energy and land anywhere on the field (`castSpell`): fireball (buildings and guards in a ring), lightning (a heavy hit and a stun), heal (a ring that heals troops every half second), freeze (defences and guards in a ring stop), rage (troops in the ring move and hit harder); their level is the town hall (damage and healing grow `levelGrowth`). Siege (`deploySiege`) lands like a card, costs energy, level = town hall: the battering ram (walls, a tank) and the catapult (boulders from 7.5 tiles). Charge! (`charge`): every troop on the field pushes to the building nearest the army, half as fast again, once every `cooldown` seconds. Each is limited per raid by town hall (`perRaid`). In the record: `{ card: 'spell:<key>', x, y, tick }`, `{ card: 'siege:<key>', x, y, tick }`, `{ card: 'charge', tick }`; the server checks the allowance, the field, the energy (siege) and the cooldown (charge). **On screen: the kit**, one column at the map's left edge (`.raid-kit`, folds away with "‹ Kit", remembered on the device), in labelled groups. **Abilities** first (RECHARGE: Charge! and each hero's special once it lands): a dark sweep empties as it recharges, the seconds left in the middle (`abilityState().left`), a gold glow and a pop when ready, grey once its hero is gone. Then **Spells** and **Siege** (LIMITED: the town hall's allowance): a pip per use, empty pips for the used ones, a siege machine's energy cost with a ring that fills as it's afforded, and grey "Used" when none are left (they never come back in that raid). Each has an icon (`TOOL_SVG`) or the hero's portrait and its name under it. Press and hold any of them (or focus it with the keyboard) for a tooltip (`holdTips` in `keep-kit.js`): what it does, radius and duration, "2 uses this raid (town hall 5)" or "Recharges every 12s"; a hold never uses it. Drag a spell or machine onto the map (or tap it, then the map; keyboard: Enter, arrows, Enter); a spell shows its ring in its own colour where it would land (it lands anywhere, so the red zone stays calm), a machine green or red like a card, the catapult its reach; let go on the kit (or off the map) to put it back. The troop picker says what your town hall brings ("You bring: 2 fireballs, 1 heal… · Charge! every 20s", `bringLine`), and the help lists it for every town hall. The campaign's hero ability and its two spells (meteor rain, reinforcements) are one "Recharge" group with the same sweep, seconds, glow and tooltips. Spells cast between ticks keep their events for the next tick (`step()` hands over what's queued), so a fireball that fells the castle shakes the screen like anything else.
- **It ends** when time runs out, when you retreat (it asks first, and says leaving still uses the raid ticket), or when every countable building is down. **Stars:** one at 50% destroyed (`starPercent`), one for the town hall, one at 100%, shown live at the top with the %. Walls, traps and tar pits don't count toward the %.
- **The raid camera**: framed on the defender's buildings, sized to the screen and `CAM.raidCloser` (1.3×) closer; the 3D camera looks down at **45°** (`RAID_ELEVATION`; the keep's is ≈51°), stretched so the ground lands on the same pixels (`createStage({ elevation })`: the 2D overlay still lines up) while people and walls show their sides (`stage.heightScale` ≈1.25, which the overlay's bars over heads use). The **action camera** (`cinematic()`, live and replays; the **🎥 Follow** button over the map, on by default, a device choice: `localStorage 'streak.keep.follow'`): once troops are down it eases after the middle of the biggest group of troops at `FIGHT_ZOOM` (1.35: a soldier about 40px tall on a 390×844 phone), punches in on a breach, a tower and the castle, and holds still while a card is being placed; any pan, pinch, wheel or double tap hands the camera to the player and the button reads "Follow" to bring it back. Pinch from the whole field to `CAM.raidMax`. Health bars and labels are a screen size that grows a little closer in and shrinks a little further out; damage numbers are 16px, heavy and outlined; your troops stand on a soft green ring (one instanced mesh). Level of detail: zoomed right out, nobody on the field casts a shadow.
- **Feel** (`js/keep-battle.js`): big shouts over the field (`shout()`: "Wall breach!" once in 5s, "Tower down!" for a defence, "Double!" and "Rampage ×N!" when buildings fall within 2.5s of each other, "Castle falls!", "Charge!", "Last 30 seconds!"); the star counter's stars pop in and the % bumps on every change; screen shake on big hits, the castle the biggest, in slow motion. **Sound** (off by default; a speaker button over the map, the Games page's switch): every shot, hit, fall, death and spell, a battle cry on each drop, a war horn at 30 seconds left, and music from `createRaidMusic()` in keep-sound.js (drums and a bass line in D minor, scheduled ahead with Web Audio, 96 then 132 beats a minute with a hi-hat and a lead in the last 30 seconds; it stops on pause, the end and close). **Results:** a "Victory!" or "Defeat" ribbon drops in (a defeat shakes, in steel), the stars drop in, and the gold flies from the stars into a vault chest whose lid jumps as each coin lands while the number counts up; a fanfare or a sad horn. Tools used are listed with the troops. **Replays** have a cinematic camera (`cinematic()`, through `scene.ease(tx, ty, zoom, k)`): it eases after the middle of the attacking army at 1.45× the fitted zoom, and holds on a big building as it falls (the castle for 2.2s) at 1.9×.
- **Drawing** (`js/keep-battle.js`): the same `createBaseScene`, in `'attack'` mode (the whole field in view, rubble for what fell, a hit flash, traps only once revealed), with troops, shots and effects painted through `afterDraw`. The sim steps at 20 Hz inside the scene's frame and troops are interpolated between ticks, so it's smooth at 60 or 120 Hz. Health bars, damage numbers, explosions, debris, screen shake on big hits; reduced motion drops the shake and the debris. Effects use `Math.random`; the battle never does. The keep page's own scene is suspended underneath. The app going to the background pauses the raid (the 10-minute limit still runs).

**Loot, decided by the server.** `game_attack_finish(attacker, attack, deploys, destroyed, ticks)` replays the energy and the hand drop by drop (each card was in hand, affordable, dropped on the field clear of every building, ticks in order and no later than the battle's end; each special played, charged and used once), checks the destroyed ids against the snapshot (and that nothing fell without troops), then works out destruction, stars and loot itself:
- the vault share: `floor(defender's gold at the start × 20% × destruction%)`, never taking the defender below **200 gold**;
- plus **half of what was waiting in each gold mine destroyed**, at most what's still in it (the mine's clock winds forward, so it really empties).
- A raid sent more than 10 minutes after it started is abandoned: nothing moves, and it still counts toward the day.
- The results screen shows the server's numbers: stars dropping in, % destroyed, gold stolen counting up with coins, the time, and the troops used, with "Watch replay" and "Back to my keep". If saving fails, the raid stays on screen with "Try again".
- **Cheat-proof enough:** Postgres can't re-run the JavaScript battle, so a forged record could claim more destruction than its troops managed. What it can't do is take more than 20% of the vault, raid more than 3 times a day, drop the defender below 200, spend energy it didn't have, or invent buildings. And the defender can watch the replay.

**Raid tickets** (`BALANCE.tickets`, mirrored in `game_battle_rules.tickets`; `sql/2026-12-kindlekeep-raids.sql`) replace the old 3 raids a day. Each day (the profile's own day, `game_profiles.timezone`, Morocco time by default) starts with `base` (2); every habit done that day adds `perHabit` (1) and finishing all of them adds `allHabits` (2); at most `maxPerDay` (10), and unused tickets don't carry over. They're counted from the habit rewards' ledger, nothing new is stored: today's `habit` rows (one per habit per day, so unticking and ticking again, or a past day, earns nothing) and today's `daily_chest` row with `source_id` '' (the weekly boss's chest has its own), minus today's non-revenge raids (`game__tickets`). `game_attack_start` checks and spends one, under the attacker's `game_profiles` row lock; revenge is free. `game_raid_tickets(profile)` is what the app shows: a 🎟️ count on the Attack tab, the Attack sheet's line ("Do a habit for +1 raid ticket"), the raid bar and the Raid button. The app never counts them itself.

**Only the last 3 raids keep a replay** (`BALANCE.rivalry.replays_kept`, mirrored in `game_rivalry_rules`): when a raid finishes or is abandoned, a trigger (`game__trim_replays`, `sql/2026-12-kindlekeep-village-and-replays.sql`) empties every older raid's `layout`, `deck` and `destroyed`, the bulk of a row. The rows stay, with their results and drops, because the rivalry stats, achievements, revenge and the day's raid count read them. The Log shows "Watch replay" only on raids that still have one (`hasReplay`).

**Defence log and replays** (the Log tab): a Defence log and an Attack log, newest first ("aya raided you — 2 stars, 63%, stole 340 gold"; "You raided aya — 1 star, 54%, took 210 gold"). The tab has a red dot while finished raids on you have `defender_seen_at` null; opening the Defence log calls `game_mark_defenses_seen`. Opening Kindlekeep with new raids on you also says so in a toast. **Watch replay** fetches the row and re-runs it (`createReplay`: seed + layout + deck + drops, stopping at `ticks`), at 1× or 2×, with each drop marked on the timeline and named on the field. A replay recorded under another `BALANCE.version` says it may not match.

**The balance** is `BALANCE` in `js/keep-balance.js`, one object: the battle (ticks, length, energy start, max and rate, hand and deck size, plot and band, path costs), loot (vault %, mine %, floor, minutes to finish), raid tickets, every troop (energy, how many a card drops, health, damage, hit speed, speed, range, targets, projectile, splash, wall multiplier, flying/floats, what it leaves on death) and every building by level (health; damage, fire rate, range, splash, air/ground for defences; damage, trigger and radius for traps). Health and damage grow 10% a hero level. The battle, replays, the Heroes screen and the building sheets all read it.
- **The server mirrors part of it** in `game_battle_rules` (energy costs, the raid length rule (`duration`, `last_minute`), energy, hand, the no-drop distance, the star %, specials' charge, loot rules, raid tickets): exactly `serverRules()`. Change both together: edit `BALANCE`, run `node tools/raid-rules.mjs` (it writes the row into `sql/2026-12-kindlekeep-raids.sql`; `tests/raid-sim.mjs` fails while they differ), re-run that file. A page whose rules are newer than the database's asks for that migration.
- **Bump `BALANCE.version`** (and `"version"` in the row) whenever a change would make an old replay play out differently.
- **Tested** in Node, nothing to install. `node tests/raid-sim.mjs`: the rules row matches `serverRules()`; every hero dropped outside a fully walled keep reaches the town hall in the middle and knocks it down (healers with a knight; wall breakers blow a hole), never idle for a second, ranged troops shooting from exactly their own range; replays with specials, spells, siege and Charge! match. **`node tests/raid-balance.mjs`** is the balance: three attackers (careless: everything in one spot; sensible: a tank first, waves, specials; smart: the weak side, tank, breakers and the ram, the catapult behind, spells on the defences that reach the push, Charge! once the wall is open) on a town hall 1, 3 and 5 keep, 24 seeds a row (216 raids, 7s; `--seeds`, `--base`, and `--modules <dir>` to run an older sim). The aims: careless 0-1 stars, sensible 1-2, smart 2-3. Round 2 of the raids, before → after (average stars): TH1 careless 0.00 → 0.00, sensible 0.29 → 1.75, smart 1.38 → 3.00; TH3 careless 0.00 → 0.04, sensible 0.00 → 2.00, smart 0.00 → 2.88; TH5 careless 0.00 → 0.00, sensible 0.00 → 1.50, smart 0.00 → 2.13 (and the same on 48 other seeds a row). Round 3 (raids as long as the village; energy 0.22 → 0.2 a second to make up for it), on 24 seeds and again on 48 others: TH1 (3:00) careless 0.00, sensible 1.54 / 1.44, smart 3.00; TH3 (3:30) careless 0.00, sensible 1.88, smart 2.83; TH5 (4:15) careless 0.00, sensible 1.88, smart 2.50. The tuning that got there: more energy and a faster last minute, a longer raid, the first star at 50%, heroes 18% a level in raids, spells growing with the town hall, a flatter defence curve (level 1 a little harder, levels 4-5 softer), wall breakers that open an iron wall in a pair. The SQL (starter defences for new and existing keeps, training, the home hero, every refusal, the app's sim accepted by the server with the same stars) against a real Postgres; the whole flow in WebKit at 390×844.

### Kindlekeep campaign (round 3)

A Kingdom Rush-style tower-defence campaign against the Gloom, built so it never runs out. It's the action between ticks of real life, and it pays, but a little: **habits stay the main source of gold.** The Campaign tab is a hub: your hero, the world map, Today's map, Endless, the Weekly boss, and Prestige once all 100 levels are won.

- **100 levels, generated** (`js/keep-levels.js`): 5 worlds × 20 (Green Valley, Desert Canyon, Frozen Peaks, Murk Swamp, Ember Lands), each with its own landscape, palette, enemy roster and pace (`worlds[].unlock`), and a boss at levels 10 and 20. A level is built from a seed (`level:<w>-<l>`, mulberry32): the road (it crosses the map 3–5 times, sometimes from two entrances; a river only ever runs in the gap between two runs, so bridges cross it), the build spots (`prepareLevelMap` picks the spots that cover the most road), the scenery and the waves. The same level is identical for both profiles. Difficulty ramps with the level's index 0–99: more waves, bigger waves (threat budgets), tougher enemies, more starting gold and bigger bounties to match. World 1's levels 1–5 are written by hand as the tutorial, each with a tip.
- **The figures come from the 3D models** (`js/keep-sprites.js`): the campaign stays painted 2D, but every hero, soldier, tower archer and member of the Gloom is drawn from a **sprite sheet rendered once from its KayKit model** (the same look, weapons and colours as the keep, raids and the Heroes screen): 23 frames (idle 4, walk 6, attack 5, hit 3, death 5) × 3 facings (front three-quarter, side, back three-quarter; the left-hand ones mirrored: six directions, picked from where the figure is heading), from the campaign's 30° angle, by an offscreen renderer that exists only while sheets are being made. The Gloom are the Skeletons pack (`LOOKS` in keep-sprites.js: grunt, runner, brute…, and the bosses by their art), tinted per world (`WORLD_TINT`: green, desert, frost, swamp, volcanic); the barracks' soldiers and the towers' archers are the Adventurers (drawTowerArt's `figure` option). Before a level starts, `spritesFor(spec, hero)` (keep-campaign.js) lists only what it needs and `prepareSprites` makes them behind a short loading bar (`spritesWithBar` in keep.js, which never waits past 12s); the painted `drawCharacter` stands in for anything not ready, or for good where 3D can't run. Memory: each sheet is one ImageBitmap with frames for DPR 2 at its drawn size (48–176 px), all of them together under `BUDGET` (10 MP; later ones are made smaller to fit); `releaseSprites()` closes them with the level (`releaseLevel`). Sheets are kept in IndexedDB (`streak-keep-sprites`, by `SPRITE_VERSION`: bump it when a look or the framing changes), written once with `toBlob` like the portraits, so later loads are instant. Measured in WebKit, 10 levels in a row: 7 sheets, 4.0 MP in a battle; back on the map after each, 0 sheets and 1.9 MP of canvas pixels, flat.
- **Zoom**: the map is framed to fit the screen (the HUD and the bar left clear); pinch (or the wheel) zooms up to 2.6× round the fingers, one finger pans once zoomed in, a double tap zooms in there or back out. While a pinch is under way the ground layer is stretched from the view it was painted for, then painted again, sharp, 220ms after it settles. The build spots follow the view.
- **The battle** (`js/keep-td.js`, no DOM, fixed 1/60s steps): archer, cannon, mage and barracks on build spots, three levels each, then a choice of **two specials** (Longbow Lodge or Volley Tower; Siege Mortar or Firebrand Bombard; Arcane Spire or Frost Sanctum; Knight Hall or Ranger Lodge). Enemy kinds: grunt, runner (fast), brute, armored (armour stops most physical damage), flyer (over soldiers; only archers and mages hit it), healer, shielded (a shield soaks damage first; magic breaks it twice as fast), splitter (bursts into splitlings), burrower (dives under part of the road). Bosses trample past soldiers and have mechanics: summon, enrage, shield, freeze (stops a tower), burrow, heal, split. 20 lives; 18+ left is three stars, 10+ two, any win one. Waves come by themselves 18s apart; calling one early pays bonus battle gold.
- **Challenges**: once a level is won, **Heroic** (enemies ×1.25, one life) and **Iron** (one tower kind, picked by the level's seed) each earn an extra star: 5 a level, 500 in all.
- **Modes**: **Endless** (opens after world 1): one generated map a week, waves forever, a new mutation every 10 waves that stacks (swift, ironclad, swarm, vigour, warded, frenzy); the score is waves survived; this week's and all-time bests for both profiles. **Today's map** (opens at 1-5): a map from the date, the same for both, one try a day; the best score of a finished day wins bonus gold, and daily wins in a row count as a streak. **Weekly boss**: the World-Eater, far too strong to kill; damage from up to 3 attempts a week adds up, and the most damage by Sunday wins a chest. **Prestige**: after all 100 levels, start again one tier up (enemies +35% health a tier, rewards +25%), with a badge on the keep's HUD; no limit on tiers.
- **The hero** joins the battle: one of yours, its stats from its raid stats at its level, grown 6% a **campaign level**; campaign levels come from campaign XP (`game_characters.xp`, earned by every win). It fights by itself; tap it (or its portrait), then a spot, to send it. Each hero has a special with a cooldown (`BALANCE.campaign.abilities`). Two spells for everyone: meteor rain and reinforcements.
- **The world map** (`js/keep-worldmap.js`): 100 nodes on a road through the five painted worlds, scrolling; each world's canvas is painted only while near the screen and released when it scrolls away. Nodes are buttons (stars, heroic and iron marks, a lock, a skull on bosses; the next level pulses). A node opens its sheet: stars, what it pays, the hero, Play, Heroic, Iron.
- **On screen** (`js/keep-campaign.js`, drawings in `js/keep-campaign-art.js` and `keep-art.js`): each world dresses the Gloom in its own colours (`worldSkin`); biome ground (sand and mesas, snow and a frozen river, swamp pools, ash and lava). Build spots are real buttons with a radial menu (specials at level 3, iron's one kind). A tapped tower shows its range; while the menu is open the option under the finger (or focused) shows the reach it would have, in gold: a new tower's, the next level's, a special's. A boss bar with its shield; mutation and boss banners; burrowers show as moving mounds; frozen towers ice over; arrow trails, beams, frost bolts, fireballs and meteors, explosions with debris and smoke, shockwaves, screen shake, hit flashes, knockback, damage numbers, coins flying to the counter, slow motion on a wave's last kill. The first tap after it opens is ignored (a phone can deliver the opening tap twice).
- **Stopping a level, and getting out of one.** A battle screen has one `stopLevel()` (`keep-campaign.js`): it cancels the animation frame, clears every timer, removes every listener outside the screen and releases captured pointers. It runs when a battle ends (the loop stops 2.5s after the results come up, so nothing renders behind the panel), when it's left, when a frame throws, and on `pagehide`. `close()` calls it, then removes the screen. Every frame is wrapped: an error shows "Something broke" with a way back to the map, never a frozen screen.
- **The UI never waits on the network.** The results panel shows at once and its buttons work while the result saves; the save gives up after 15s with "Try again" and a toast. "Next level" waits for the save and only appears if the server counted the win (not "too quick"). After a battle, `onClose` puts the map (or the keep) back **synchronously** (`showCampaignHome`) before anything else; every way out of `startCampaign`, failures included, ends there. The keep is `inert` while a battle or the map is up, so a path that forgets to restore it freezes the whole app (that was the bug: a refused "Next level" left the keep inert under a hidden map).
- **Light on Supabase** (free plan): a battle is two requests, `game_campaign_start` and `game_campaign_finish`, and nothing is saved per frame or per wave. What the finish returns (wallet, XP, cards, the counted stars) is applied locally (`applyCampaignResult`) and the map updates in place (`worldMap.update`); nothing is read back. Opening the keep makes one campaign call (`game_campaign_open`, for the tier); the hub reads the rest once, and again only after 5 minutes. Campaign requests time out after 15s.
- **`?debug=1`** adds Win, Lose, Break and Slow buttons to the battle HUD: end the battle at once (`battle.debugEnd`), throw in the loop, or burn 30ms a frame (to test the automatic drop to Low). `&fps=off` turns that drop off, for measuring High. `window.__campDebug` (debug only, removed on close) exposes the battle and its entity counts to tests. A win under the level's minimum time is refused by the server as too quick, by design.

#### Kindlekeep memory rules (iPhone)

iOS WebKit kills a page that holds too much ("A problem repeatedly occurred on …/keep.html"), at a fraction of what desktop Chrome allows, and it frees a dropped canvas only when its own GC gets round to it. Every Kindlekeep screen keeps to these rules; a change that breaks one is a crash on a phone, even if Chrome never notices.

- **Canvas sizes go through the budget in `keep-paint.js`.** Never `devicePixelRatio` directly.
  - `canvasScale('screen')` (at most 2, Low 1.25) for a game canvas: the keep, a raid, a battle, portraits, icons.
  - `canvasScale('layer')` (at most 1.5, Low 1) for a big pre-rendered layer: a battle's ground, map thumbnails, the world map's sections.
  - `fitScale(w, h, scale)` keeps any one canvas under `MAX_CANVAS_PIXELS` (4 million), and all of them together stay well under 50 million.
  - Sprites share one budget (6M device pixels on a phone, 2.5M on Low) and one zoom cap (`maxBucket`).
- **Nothing pre-renders a whole big map.**
  - The keep's ground is 256px chunks.
  - The world map paints only the sections near the screen and releases the rest.
  - A battle's ground is one screen-sized layer.
- **A canvas that's done with is zeroed before it's dropped** (`releaseCanvases(node)`). That covers:
  - every sheet re-render and close (`renderSheet`, `closeSheet`);
  - the hero modal, the world map's level sheet, and the world map on close;
  - a battle's canvases, and the keep scene's `destroy`.
- **Hidden screens hold no pixels.**
  - `scene.suspend(true)` zeroes the keep's canvas and clears the sprites while a battle, the world map or a raid is on top; resuming repaints.
  - The world map releases every section while a battle hides it.
- **Teardown before results (`releaseLevel` in `keep-campaign.js`).** When a battle ends, the outcome is captured first (`takeOutcome`: `score()` reads the enemies). Then everything goes:
  - the frame loop, timers and listeners (`stopLevel`);
  - the screen and ground canvases;
  - the sprites, effects, enemies, projectiles, soldiers, zones and towers;
  - the build spots.

  Only then do the results show: plain HTML over a CSS backdrop (`.camp.is-released`), hero rewards as badges, not portrait canvases. The next level is built only when "Next level" is tapped. `close()` runs the same teardown, then zeroes everything left in the screen and drops the graphics listener.
- **Effects are capped** (`fx()` in `keep-campaign.js`): 300 in all (120 on Low), and per kind:
  - damage numbers 40, coins 40, debris 80, sparks 80, smoke 60, fire 60, heals 30.

  Past a cap the oldest goes first. Low drops smoke and debris entirely, and the glows and shadows under towers and enemies. Every effect goes through `fx()`; never push to `effects` directly.
- **A frame allocates nothing it can reuse.**
  - Spent effects are compacted in place.
  - The draw list is a pool of reused entries, not a closure per thing per frame.
  - The sim's per-tick lists are pruned in place (`prune` in `keep-td.js`).
- **No full-screen `backdrop-filter` over a game canvas** (it costs iOS another screen of GPU memory): the battle panel uses a solid scrim.
- **No `toDataURL`, and `getImageData` only for one marker pixel** (`canvasAlive`), never a map or a picture. The exceptions: hero portraits (224 × 224 each) and the campaign's sprite sheets are saved to IndexedDB with `toBlob`, once per version.
- **Graphics: High / Low.**
  - The switch is in the Campaign hub and the battle's pause menu. It's a device preference (`localStorage 'streak.keep.graphics'`, like the sound), applied live through the `kindlekeep:graphics` event.
  - **Low only ever reduces decoration**: resolution, the sprite budget, particles (smoke and debris off), glows and shadows. The road, build spots, towers, the castle, enemies, heroes, soldiers and the UI are always drawn.
  - Below 40 fps for 3 seconds in a row, a battle drops to Low for the rest of the visit, once, with a toast (`lowerGraphicsForNow`). A resize empties a canvas, so `layout()` draws again at once: no frame is ever shown blank.
- **Canvases can come back blank on iOS, so every cached one is checked.**
  - Near the memory limit a new canvas gets no pixels (it silently draws nothing), and a cached one's pixels can be purged. That was "the map vanishes": the road, castle, towers and trees are cached; heroes and soldiers are drawn fresh.
  - Every cached canvas carries a **marker**: one extra row at the bottom, cut off when drawn, with an opaque pixel (`stampMarker`, `canvasAlive` in `keep-paint.js`). Stamp it with plain `source-over`: **never `globalCompositeOperation = 'copy'`, which WebKit treats as unbounded and which wipes the whole canvas** (Chromium doesn't).
  - A sprite whose canvas fails its marker when made is **drawn directly** instead (`entry.direct`) and retried after 1.5s. A sprite in use is re-checked every 20 frames; a lost one drops the whole cache (`canvasesLost`) and fires `kindlekeep:canvas-lost`.
  - A battle's ground layer is checked when painted, every 30 frames, and on `kindlekeep:canvas-lost`. Without a layer, the ground is painted straight onto the screen each frame, and a layer is tried again every 2s. Each level paints its own layer; nothing cached is shared between levels.
  - Canvas factories (`characterCanvas`, `buildingIcon`, `mapThumbnail`, world map sections) return an empty canvas, never an error, when no context can be had.
- **Canvases are pooled, not churned.** Sprites and the battle's ground layer come from `takeCanvas` and go back through `giveBack` (zeroed, at most 200 spare). WebKit frees a canvas element and its context only when its garbage collector runs, and doesn't feel their weight.
- **One-off paintings don't use the sprite cache.** World map sections and map thumbnails are painted once, so their trees are drawn directly (`drawTree(..., null)`): a sprite per tree was ~150 new canvases per map visit.
- **Native objects are cached, not made per call.** One `CanvasPattern` per texture (`patternFor`): WebKit gives each pattern its own copy of the tile, invisible to the collector.
- **Caches are bounded.** `prepareLevelMap` keeps the last 4 maps (it used to keep every level ever played); the sprite cache has its pixel budget; the pool has its cap.
- **The memory overlay** (`js/keep-debug.js`, `?debug=1` only): fps, canvases with pixels / alive, total MP and the largest, sprites, canvases that failed or were lost, the ground's state, entities, particles, levels played and page loads this session (a jump in loads means iOS reloaded the page). `memorySnapshot()` and `canvasCensus()` are what the tests read.
- **Coming back after iOS reloads the page** (`keep.js`, sessionStorage):
  - `streak.keep.place` is `campaign` while the world map or a battle is open: a reload lands back on the world map, not the keep.
  - `streak.keep.pendingFinish` holds a battle's result from just before it's sent until the server answers. The next load sends it again ("Your last battle was saved."); the server refuses a second one, so nothing pays twice.
  - The results screen has already sent the save before it shows its buttons.
- **Testing memory in WebKit** (the iPhone's engine; Playwright's WebKit runs on Windows):
  - Never let Playwright hold an element: `waitForSelector`, `$`, locators' `dispatchEvent`, and a `waitForFunction` that returns an element all pin it, and its whole detached tree, until the page closes. In WebKit that fakes a leak, and after ~90 sheet renders it crashes the page.
  - Click inside the page (`page.evaluate`) and wait on booleans.
- **Measured, not guessed**, in Chromium at 390×844 and DPR 3 with a canvas probe (every canvas through WeakRefs, pixels held, ones dropped unzeroed, timers, listeners, heap after forced GC):

  | | before | after |
  |---|---|---|
  | during a battle | 17–19M canvas pixels | 4.5–7.8M |
  | on the results screen | 17M | 0.2M |
  | back on the map | 14–19M, plus 10 portraits dropped unzeroed per level | 3.6–7.1M, none dropped unzeroed |

  Twenty levels in a row and 30 Endless waves stay flat. Re-run the probe after any canvas change: memory must stay flat from level to level.

  Then in **WebKit**, 10 levels in a row with every click in the page. After every level, back on the map, it's the same: 1.92 MP and 0 sprites on High, 0.95 MP on Low; 0 entities, 0 particles, nothing failed or lost. Canvas objects stay at about 90–110 (the pool plus what's on screen). During a battle it's 2.8–3.3 MP on High and 1.2–1.4 MP on Low.
- **Sound** (`js/keep-sound.js`): synthesised, off by default, the same switch as the Games page.
- **What it pays is the server's** (`sql/2026-11-kindlekeep-worlds.sql`): `game_campaign_open` (tier, today, week, the rules; settles finished Daily maps and Weekly bosses), `game_campaign_start(profile, mode, world, level, hero)` (unlocks in order per tier; heroic and iron need a win; Endless needs world 1; Daily and Weekly need 1-5; one Daily a day, 3 Weekly attempts), `game_campaign_finish(profile, run, result)` (result = stars, score, waves or damage), `game_campaign_prestige`. New stars pay once ever per tier (gold, and a card per star for one hero you have); replays pay a trickle, 5 a day; every win pays hero XP. Results are checked against the clock: a level won faster than `min_seconds_base + min_seconds_per_index × index`, Endless waves beyond time ÷ `seconds_per_wave`, Weekly damage beyond time × `max_dps`, a Daily score over the cap, all refused or cut. The whole campaign pays about 4,000 gold a tier.
- **Balance**: every number is `BALANCE.campaign` in `keep-balance.js`: towers and specials, enemies and bosses, worlds, the generator's ramp, the modes, hero XP, abilities, spells, and `rewards`. `rewards` is MIRRORED in `game_campaign_rules`: a battle refuses to start if they differ (`campaignRulesMatch`), so change both and bump `rewards.version`. None of it touches the raid's `game_battle_rules` or `BALANCE.version`.
- **Tested**: a headless bot (three strategies: mixed, magic-heavy, physical-heavy; upgrades, specials, abilities, spells) plays levels 1, 5, 10, 12, 15, 18 and 20 of every world; every one is won by at least one strategy, lives left shrink world by world, boss levels are the hardest. Heroic and Iron, a prestige tier, the Daily map, Endless (about 38 waves) and the Weekly boss too. And against a real Postgres: every rule above, the migration over the first campaign, read-only tables.

### Kindlekeep Wild lands (raids, round 3)

Computer villages to raid as often as you like, beside the raids on the other profile, which stay exactly as they were (raid tickets, revenge, shields, trophies). The Attack sheet has two tabs, **Rival** (scout the other profile's keep, as before) and **Wild lands** (what it is, today's gold, the board, "Open the Wild lands map"). Every number is `BALANCE.wild`, mirrored whole in `game_wild_rules` (`wildRules()`, `wildRulesMatch`): change both (`node tools/wild-rules.mjs` writes the row into the migration; `tests/wild-sim.mjs` fails while they differ), bump `wild.version`, re-run `sql/2026-12-kindlekeep-wild.sql`.

- **Six villages** per profile (`WILD_SLOTS` in `keep-wild.js`): a Bandit camp (Easy), a Skeleton outpost (Fair), a Raider fort (Tough), a Bone keep (Hard), a Dark citadel (Very hard), and a **Warlord's stronghold** (Brutal), a new one every week (the profile's Monday; `warlord.lords` round and round, each with a boss hero kept home at level 5), the same stronghold for everyone that week. Each has a name and rank ("Bandit camp III": `wildName`, `roman`), a banner and a difficulty badge (`wildBanner`, `wildBadge` in keep-wildmap.js; `--wild-*` tokens), and a **power**: 4 a town hall level + 1 per 250 trophies + the tier's `offset` + 2 per rank (`wildPower`, the server's `game__wild_power`), so there's always something easy, something fair and something brutal.
- **Camps laid out from a seed** (`wildLayout(village)` in `keep-wild.js`, no DOM, no trigonometry, the same camp on every device): the town hall in the middle, the defences round it one type after another so they cover each other, then by style: a camp scattered behind short broken palisades; an outpost in a ring of walls with two breaches; a fort in a whole ring with traps on the way in and the gold outside; a keep with walls right round its town hall inside the ring; a citadel cut into four compartments, traps everywhere. How many of each building is `counts[type] = [base, per 10 power, most]` and their level `floor(power / levelEvery) + levelBonus` (1-5, capped by each type's top level): `wildSpec`, exactly the server's `game__wild_spec`. Guards: `guardsPerPost` at every guard post, of the tier's kinds. They're the same buildings and models as a keep; the garrison and the tower lookouts are the Skeletons (`HERO_LOOKS` `wild_spearman`, `wild_archerguard`, `wild_knightguard`, `wild_tower`, `wild_mage`: `wildLookKey`), in the scout view (`life.setWild`: no villagers, cats, chickens or passers-by) and in the raid (`createRaid3d({ wild })`, `createVillage({ wild })`).
- **The map** (`keep-wildmap.js`, `openWildMap`): its own Three.js stage on its own canvas (made when it opens, given back whole when it closes; the keep's stage is suspended under it), a valley with the six villages along a winding road, each a cluster of kit buildings in its tier's look (tinted copies of the kit material, freed on close) under waving banners, scaffolding while one rebuilds, rubble when the Warlord is down. Over each village a label button: banner, name, difficulty, power, "Rebuilding · 23m" / "Best ★★☆". Drag or scroll up and down. A tap opens the village's sheet: power, building level, **raid time**, what it pays (up to N gold at 100% and what's left of today's cap, XP for every hero, cards every raid, gems for beating it), Scout. **Rivals** shows the board between the profiles ("aya beat the Dark citadel III", Warlords defeated, raids won); **Raids** the last raids with their replays.
- **Scouting and raiding**: Scout lays the camp out (`scoutWild`), and the keep scene shows it read-only like a rival's keep (traps hidden), with the raid bar (up to N gold, raid time, no raid ticket, the XP) and Pick troops; "Raid the Bandit camp (free)". `game_wild_start(profile, slot, deck, layout, defenders)` works the village out again from its own numbers and refuses a camp that isn't exactly it (every count, level, size, inside the plot, nothing overlapping, guards at real posts, the week's boss), then keeps it as the raid's snapshot with its length (`game__raid_seconds`). Spells, specials, siege, Charge!, damage, the music and the replays are a rival raid's (`openRaid({ wild })`); the HUD's gold preview is `goldAt(destruction)` up to today's room.
- **What it pays** (`game_wild_finish`, the record checked by the same `game__check_record` as a rival raid): every hero that came gets `pay.xp[0] + pay.xp[1] × stars` campaign XP, one of them `pay.cards[stars]` cards (`game__add_cards`), and gold by how much fell (`pay.gold[0] + pay.gold[1] × power` at 100%) up to `goldPerDay` (1,000) a day across the Wild lands, shown as "Wild lands gold today: 600 / 1,000"; past the cap a raid still pays XP and cards. A raid pays only if troops landed and it took at least half its own length in real time. `beatStars` (1) or more **beats** the village: its gems (the Warlord's 10), then it rebuilds `rebuildMinutes` and comes back a rank stronger; the Warlord is done for the week. No trophies, no shields (yours or anyone's), no raid tickets. Beating your hardest village yet, or a Warlord, tells the others in the bell (type `wild`: "🗺️ aya beat the Raider fort II in the Wild lands", `?open=wild`). Only the last 3 Wild lands raids keep their replay.
- **Results**: Victory / Defeat, "Bandit camp II beaten" and what it rebuilds into, stars, %, gold, time, then the XP, the cards, the gems and the day's gold against the cap; Watch replay and Back to the map.
- **Tested**: `node tests/wild-sim.mjs`: the rules row; every slot at powers 1-70 and 12 seeds makes a camp the server would accept (1,728 camps); the balance, careless / sensible / smart (the raid-balance bots) against every tier for a town hall 1, 3 and 5 attacker, aims in `AIMS` (careless gets little past the outpost; the best planned attack takes the camp and the outpost, two stars off the fort, one or two off the bone keep and the citadel, next to nothing off the Warlord; every row on its aim); replays exact. Against a real Postgres: the server's spec, power and Warlord are the app's, every camp accepted and every tampered one refused, XP, cards, capped gold, gems, rebuilding, ranks, the Warlord once a week, the bell, replays trimmed, nothing writable (53 checks). In WebKit at 390×844: the whole flow, and 10 raids in a row (each tier, twice round: map, scout, raid, results, the map, the keep) with memory flat: back on the keep after each, 2.65-2.72 MP of canvas pixels, 179-188 geometries and 35-36 textures (2.75 MP, 189 and 40 before the first), the map and the raid layer gone, no errors.

### Kindlekeep rivalry (round 4)

Everything here is decided by the server (`sql/2026-12-kindlekeep-rivalry.sql`) from its copy of `BALANCE.life` and `BALANCE.rivalry`, mirrored in `game_rivalry_rules`. The app shows previews (`trophyPreview`, the raid bar's "up to") and what the server answered. A raid refuses to start if the app's copy differs (`rivalryRulesMatch`; `allow_fake_time` is left out of the comparison).

- **Revenge.** A finished raid on you with at least one star can be answered once, within `revenge.hours` (24) of it ending: the Log's defence rows carry a **🔥 Revenge** button with the time left, as do the "While you were away" screen and the bell's line. A revenge is `game_attack_start(..., p_revenge_of)`: it goes **through their shield**, **costs no raid ticket**, and marks the raid answered (`revenge_attack`) the moment it starts, so it can't be tried twice (an abandoned revenge is spent). Won with `revenge.min_stars` (2) or more, the vault share is at least **what they stole + 25%** (`bonus_percent`), still never below the defender's 200 floor. A revenge can't itself be revenged. Answered raids show "Revenge taken ✓" with the revenge's stars.
- **Shields** (`game_profiles.shield_until`): a raid on you leaves 4 / 8 / 12 hours for 1 / 2 / 3 stars (`hours_by_stars`, at least that long from now); **finishing every habit** in a day adds 4 hours (`life.habit_shield_hours`), once a day, through `game_claim_habit` and the ledger (`habit_shield`); never more than `max_hours` (24) ahead. A shielded keep can't be raided (`game_attack_start` says for how long), except for revenge. **Any attack, revenge included, drops your own shield**, and the app asks first ("Attacking will drop your shield. Continue?"). On screen: a glass dome over the keep (`drawShieldDome` in `keep-world.js`, through the scene's `afterDraw`; gradients made once per palette, nothing allocated per frame, still under reduced motion, no sparkles on Low), a countdown chip in the HUD, the same dome and "Shielded for 3h 12m" when scouting a shielded keep. The bell warns "🛡️ Your shield ends in 1h" (`warn_minutes`), written by the poll once per shield.
- **Trophies** (`game_attack_finish`): a won raid gains `win[stars]` (10 / 16 / 24) plus `per_100_above` (4) per 100 trophies the defender has over the attacker (minus when below), capped at ±`bonus_cap` (12), at least `min_gain`; the defender loses `defender_loss_percent` (60%) of that. A failed raid (0 stars) costs the attacker `fail_loss` (5) and pays the defender `defend_gain` (3). A raid that dropped no troops moves none. Never below 0; the deltas recorded are the real ones. Rounding is `floor(x + 0.5)`, the same as `Math.round`, so the preview matches.
- **Leagues** by trophies: Bronze 0, Silver 100, Gold 300, Crystal 600, Legend 1000 (`rivalry.leagues`). Each has a crest badge drawn in SVG in the game's style (`leagueBadge` in `keep-league.js`, `--league-*` tokens, the Legend one with wings and a shine): on the keep's HUD (it opens the Rivalry sheet), the scout view, the raid HUD, the raid results ("+18 trophies · up to Gold league!"), the Rivalry sheet.
- **Seasons** are calendar months in `season.timezone`. There's no cron (free plan): **`game_season_check`** runs when anyone opens Kindlekeep (and when the app comes back in a new month). The first call of a new month locks `game_season_state`, writes everyone's result to `game_season_results` (trophies, peak, league, rank), resets trophies above `reset_above` (300) to keep `keep_percent` (50%) of what's above it, and notifies each profile ("🏆 Season over — claim your Gold chest"). The chest is opened from the Rivalry sheet (`game_claim_season`, prize by league in `season.chests`, once). The same call deletes notifications older than `notifications.keep_days` (30). **Testing a rollover:** on a test database set `rivalry.allow_fake_time` to true in the rules row, then open `keep.html?debug=1&now=2026-12-01T09:00:00Z`; the server ignores `p_now` everywhere else.
- **Achievements** (`rivalry.achievements`: key, metric, goal, prize): unlocked by the server as they happen (`game__achievements`, called after a raid, and by triggers on campaign progress, tier, Endless, the streak chest, Daily and Weekly wins, and season results), each with a notification; the chest is claimed on the Rivalry sheet (`game_claim_achievement`, once). The metrics are counted in one place, `game__metrics`.
- **"While you were away…"**: opening Kindlekeep with unseen raids on you shows a full-screen card before anything else (up to three raids: who, stars, gold and trophies lost, **Watch replay** and **Revenge**, the shield you now have). It marks the raids seen (and their bell lines read).
- **The Rivalry sheet** (tap the league chip): **Rivals**, a big score of raids won against each other ("mohamed 14 – 11 aya") and a table: raids won, gold stolen, revenge success rate, longest win streak, 3-star raids, campaign, Endless best wave, Daily map wins, Weekly boss wins, trophies, league. **Season**: your league, progress to the next, the ladder, chests to open, past seasons ("November: mohamed Gold, aya Crystal"). **Achievements**: every one with progress, "Open chest" when unlocked, whether the rival has it. All of it is one call, `game_rivalry(profile, other)`, re-read after a minute at most.
- **How the game works** (the ? in the HUD): rewards from habits, building, raids, revenge, shields, trophies and leagues, seasons, the campaign, achievements and the bell. Every number in it is read from `BALANCE`, so it can't go out of date.

### Kindlekeep's living village (round 5)

The keep is a village (`js/keep-life.js`; every number is `BALANCE.village`, which isn't mirrored on the server: it's only looks). One `createVillage({ mode })` per scene: `'own'` and `'scout'` on the keep page (`setMode` switches), `'raid'` on the raid screen.

- **Villagers at work**, 8 at town hall 1 and 2 more a level up to 15 (`villagers`), each with a role from `roles`: **miners** push carts from a gold mine to a vault (the vault's coin pile grows with stored gold: `setWallet`), **builders** climb the scaffolding of whatever is upgrading (hammering, sparks, dust; the scaffolding is the building's own and goes when it's done), the keep's **guards** (its real ones, `setGuards`, up to `guards.shown`) keep watch in a small formation round their guard post (`guardSlot`: a slot each, the row in front from the middle out, then the sides, then behind), archer guards a wall spot each near their post (`nthNearest`), and one at a time salutes at the town hall door (in a raid the battle draws them fighting instead), a **smith** hammers at a glowing forge, a **farmer** hoes a field west of the plot, two **kids** play tag in the square, and the rest wander between buildings, the square and two cottages by the road; in the day they pause only briefly before walking on (`work.stroll`), and builders with no site stroll rather than wait at their hut. **Passers-by** (`BALANCE.village.passersby`, `TRAVELLERS` in keep-data.js): in the day a traveller walks in from the road every few seconds, up to 3 at once (1 on Low), stops at two to four places (the market, the tavern, the bakery, the town hall, a house, the fountain) and goes on its way, straight out in a raid or at dusk; tapped, each says its own line. They take their own pool slots after the guards' and never count toward the headcount, so the habits still decide who lives in the keep. Also chickens, a cat on the town hall roof, chimney smoke from the cottages. **Local avoidance** (`avoid`, `BALANCE.village.avoid`): two people closer than half a tile are pushed apart each frame by an offset (`sx`, `sy`) on top of where they logically stand, which eases back to nothing once there's room, so a crowd spreads out and nobody stands inside anybody; paths and plans are untouched, and the 3D village draws the offset. They walk the plot's grid (26 × 26 tiles, the plot and a 3-tile margin): a breadth-first search, 8 directions, round buildings, walls and props, on shared typed arrays (nothing allocated per search). Props (forge, statue, cottages, lamps, square) take the free tile nearest where they belong whenever the layout changes.
- **A raid on the keep.** `game_village` returns `under_attack` (a raid on this keep is being played now); the keep asks it on the bell's 30-second beat. The bell rings and swings, every flag turns red, villagers drop their tools and run into the town hall (it's barred shut), guards take torches to the walls. When it ends the "While you were away" card shows, and when that closes the villagers come back out one by one and **repair and sweep** for `reactions.repair` seconds (the raid got a star) or **cheer under confetti** (the keep held). The raid screen (live and replays) has its own village in `'raid'` mode: everyone runs for the town hall as the battle starts. Graphics Low never turns any of this off.
- **Tied to the habits.** `game_village` also returns today's habits and how many are done, and the streak (still alive if it reached yesterday). All done: a festival (lanterns over the square, music notes, dancing). None done yet: a sleepy keep (some stay home, the rest walk slower, z's). The streak raises a statue of the owner in the square (a sash in their colour), grander at 7, 30 and 100 days (`statueTiers`), and a flame on the town hall roof sized by the streak (`flame`). Someone scouting the keep leaves a `visit` notification (once a day); the next time the keep's owner opens it within 12 hours, a messenger walks in from the road with a heart (once a session per visit).
- **The daily routine** (`BALANCE.village.routine`, Morocco hours): at sunrise villagers come out of their houses one by one and stretch; morning and afternoon they work at their buildings; at noon they eat together at a long table set out in the square; from the evening most grown-ups go to the tavern, and at sunset the rest walk home as the lamps light; at night they sleep (z's drift up over the houses) and the guards carry torches. A new part of the day makes everyone look up from what they're doing. Walls can be climbed at a steep cost when planning a walk (`BALANCE.village.paths.wall`), so a walled-in square is never cut off. `?debug=1` exposes `__village.setHour(h)` for tests.
- **Named villagers** (`VILLAGERS` and `GUARD_NAMES` in `keep-data.js`): every villager and guard has a name and a personality (lazy, chatty, brave, grumpy, cheerful, proud, dreamy, shy). A tap shows a two-line bubble, the name over what they say: their personality, their job, the time of day and your habits ("Morning, boss! 4 habits to go."). Lazy ones nap now and then (z's), chatty ones talk to nobody in particular (`BALANCE.village.personality`).
- **Rio and Leah** (`BALANCE.village.cats`, in the keep of any profile named in `cats.owners` (any case: Topsy, mohamed) and of the owner's profile (`can_clear_chats`), and there when anyone scouts it): Rio is black with a white chest and white paw tips; Leah is white with orange ears, an orange patch on her back and an orange tail. They walk the village's grid like the villagers (`route` with `isCat`), never through anything: round buildings, props and anything tall, and up onto or over walls and low things (`blocked` 4: a bench, a flower bed) in a jump: a crouch, a leap in an arc (`catJump`: the line from one height to the other lifted by a parabola that clears the top), a soft landing; things no higher than `jump.overMax` are cleared in one leap, walls are jumped onto and off (a jump counts `jump.cost` when planning, so a short way round still wins). How high each perch is (`perchH`) follows its 3D look (`perch`: wood or stone wall, higher on a post; a bench; a flower bed). They wander, trot a long way, nap on walls and benches (and in the sun), stretch when they wake, groom while sitting, Leah chases butterflies (round and round, turning back at anything in the way), they sit by the bakery hoping for food (and Rio by the vault), curl up together by the town hall door at night, and run into the town hall when a raid starts. People and cats keep out of each other's way (`avoid` covers both; a cat gives way, and is never nudged into anything). A tap shows their name with a heart and a line of their own (`CAT_LINES`), and a meow if sound is on. Drawn with paths on the scene's canvas (`drawPetCat`), no canvases.
- **The habits shape the village** (`BALANCE.keep.villagers` and `.happiness`, mirrored in `game_keep_rules` v2, decided by the server): `game_village` settles each finished day (`game_profiles.villagers`, `village_day`): every habit done brings a villager, up to the room (a base, more a town hall level, each house's), none done sends one away, never below the minimum; the app toasts who came and went, and the village shows that many. **Happiness** (0–100, `game__happiness`): the streak, today's habits, a bakery, a tavern and decorations; a chip in the HUD (😊 / 🙂 / ☹️) opens what it's made of. Happy (from `happy`): `game_collect` pays `mineBonus`% more, villagers walk with a spring and hearts float up; unhappy (under `unhappy`): a grey sky, slow walks and glum lines.
- **Decorations** (Decor tab; at once, not in raids, `in_raids = false`): flower bed, lantern (lit at night), bench, young tree, banner (its cloth in the owner's colour), fountain (town hall 2, water arcing and rings on the pool). They raise happiness.
- **Habit buildings** (the build bar's Habits tab; `BALANCE.keep.habitBuildings`, in `game_keep_rules` v3): a library, a training ground, a small mosque and a scribe's desk. Each listens to one of the profile's habits (`game_habit_links`; `game_link_habit`, the popover's picker puts likely habits first: reading for the library, sport for the training ground, prayer for the mosque, a journal for the desk). When that habit's own streak (`game__habit_streak`, alive up to yesterday) reaches `streak` days the card says Free! and `game_build_habit` builds it, once, at no cost; they can't be bought and stay out of raids. Villagers read at the library (a book), lift at the training ground (weights), a dreamy one writes at the desk, and some walk to the mosque at prayer time; the mosque glows for `BALANCE.village.prayer.glowMinutes` from each of the five times in `prayer.times` (Morocco time, editable: they move with the seasons).
- **Visitors and events**: a **travelling merchant** sets up beside the market on `BALANCE.keep.merchant.chance` of days (picked from the date, the same days for everyone; mirrored in `game_keep_rules` v4): a striped wagon; a tap on it (or the market's sheet) opens his wares, a few heroes' cards for gold by rarity, each once a day (`game_merchant`, `game_buy_from_merchant`; the ledger's `merchant` rows). Market day is every Friday. Home from a raid that took a star, the village celebrates; after a raid on you it repairs. On some days (`BALANCE.village.guest`) a guest from the other keep walks in from the road, wanders about with a word for whoever taps them, and goes home (`?guest=1` previews one).
- **Pets** (`BALANCE.village.pets`, by streak days): a dog round the square (7), a goat by the farm (14), a horse by the road (30), with the chickens; and Rio and Leah. **It never rains** in the keep (the owner's choice): `weatherAt` only gives clear skies, or snow in winter. The rain code (umbrellas, hurrying home, `BALANCE.village.rain`) is still there, unused; snow still blows through the trees.
- **Time and weather.** The hour is Morocco's (`villageClock`, `BALANCE.village.timezone`), for daylight too; `?hour=21` still previews. Night (`night.from`–`night.to`): villagers go home, guards carry torches, lamps and windows glow, fireflies. Weather changes every `weather.slotHours` hours, the same on every device (seeded by the slot): clear, or snow in `snowMonths`; never rain (`?weather=rain` shows a clear day). Decorations by date from `events` (Ramadan: lanterns and a crescent; Eid: bunting) and `anniversary` ('MM-DD', hearts), editable in the config. Previews: `?weather=snow|clear`, `?event=ramadan|eid|anniversary`.
- **Taps.** A villager (or the forge, the statue, a chicken) says something in a bubble: a line from `VILLAGER_LINES` in `keep-data.js` or about the day ("2 habits left, boss!", the streak, a full vault). A tapped building reacts as its sheet opens: the town hall's bell rings, a mine's wheel races, anything else bounces. A mine's coin bubble collects straight away when tapped (`bubbleAt` in the scene, `onCollect` → `game_collect`), and coins fly to the gold counter.
- **Sound** (off by default, the Games switch): birdsong and wind now and then, hammering, the warning bell, cheering (`bell`, `hammer`, `cheer`, `chirp`, `wind` in `keep-sound.js`).
- **Memory.** The village makes **no canvases**: villagers, props, particles and weather are paths drawn on the scene's own canvas each frame, with the shared soft blobs (one per palette colour) for glows. The villager pool (16), the particles (`particles.high`/`low`, oldest replaced first) and the glow points are fixed and reused; sort entries are one proxy per villager. Graphics Low: half the villagers (never under `villagers.lowMin`), no weather particles or puddles, fewer particles, no dust; reactions to raids still happen. Reduced motion holds the village still. `?debug=1` exposes `window.__village` (state, villagers, setAlarm, react, visit, tap) for tests.

### Notifications (the bell, every page)

The chat is for what the profiles type to each other, and nothing else. **Game events never go into `messages`**: they go to `game_notifications`, shown by the bell (`js/notifications.js`).
- A bell sits next to the chat icon in every page's top bar, and in Kindlekeep's HUD (which has no top bar), with a red badge of the unread count.
- Its panel shares the chat panel's frame (and closes it; one at a time): newest first, grouped by day, each line an icon, a short sentence the app writes from the payload, and the time. Tapping a line goes straight to the place: the defence log (`keep.html?raid=`), the revenge (`?revenge=`), a replay (`?replay=`), the season chest (`?season=`), the achievements (`?open=achievements`), a match (`games.html?match=`), today's round (`?daily=fishing`), a game (`?play=archery`). A page that can open it in place (the keep, the Games page) cancels the `streak:open-notification` event and does so without a reload. Opening the panel marks what it shows as read; **Mark all read** marks the rest.
- **One request every 30 seconds** while the page is visible, on the presence beat, never faster (and at most once in 10 seconds when the app comes back): `game_notify_poll(profile)` returns `{ unread, turns, raids, revenge, rewards, shield_until, trophies }`. It also writes the notifications that come from time passing: the shield warning and yesterday's daily challenge result. The Games tab's dot is painted from the same answer, so it no longer polls on its own. The list is read only when the panel opens (the last 50).
- Before the rivalry migration is run the bell hides itself and the dot falls back to counting turns.
- A `visit` line ("💌 aya came by to look at your keep") comes from scouting, once a day per visitor.
- `sql/2026-12-move-game-lines-out-of-chat.sql` (optional, once) moved the board games' old automatic chat lines into the bell; it matches only the exact sentences the app used to write.

### Settings
- **Profiles** — add, rename, recolor, remove.
- **Options** — edit the dropdown lists (instruments, setups, sessions, emotions) and finance categories.
- **Currency** — one field: the MAD-per-USD exchange rate, typed manually. There is no base-currency setting; each section's currency is fixed.
- **Chat & presence** — two toggles, per profile: "Show my online status" (whether your dot and last-seen show in the other profile's top bar) and "Enable chat" (whether your top bar shows the chat icon).
- **Appearance** — dark/light toggle, persisted per profile.

### Presence & chat (top bar, every section page)
- Every profile writes its own `last_seen` once on load and every 2 minutes while the app is open, and others' last-seen is re-read every 30 seconds.
- The top bar shows a presence pill per other profile whose `show_online_status` is true: avatar with a green dot when seen within the last 2 minutes, otherwise an "Active 3h ago" label.
- The chat holds only what people type. No code writes a game event (or anything else automatic) into `messages`; those go to the bell.
- The chat icon (shown only when the active profile's `chat_enabled` is true) opens a panel that polls every 15 seconds, groups messages by day, sends on Enter, and marks received messages as read while the panel is open and visible. Sent messages show a live read receipt — a single tick until the recipient reads them, then a double tick with the read time. When more than one other profile exists, the panel tabs between conversations.
- Profiles whose `can_clear_chats` is true (the owner, flagged in SQL — currently `mohamed`) also get a trash button in the panel header. It asks for confirmation, then deletes the whole conversation with that profile in both directions — the other side sees an empty thread on its next poll.

---

## 6. Dropdown option lists (`constants.js`)

Seed values — all user-editable from Settings:

- **Sessions:** Asian, London, New York AM, New York PM, Overlap
- **Directions:** Long, Short
- **Emotions:** Calm, Confident, Impatient, Fearful, Greedy, Revenge, FOMO, Bored
- **Setups:** Breakout, Reversal, Trend continuation, Range, Liquidity sweep, Order block, Fair value gap, News
- **Outcomes:** Win, Loss, Breakeven
- **Instruments:** XAUUSD, EURUSD, GBPUSD, USDJPY, NAS100, US30, SPX500, BTCUSD, ETHUSD
- **Event colours** (planner, fixed): Ember, Teal, Green, Lilac, Violet, Brick — stored as lowercase keys, drawn with `--series-1`…`--series-6`

---

## 7. Design direction

Read `.claude/skills/frontend-design/SKILL.md` conventions before writing any CSS: make deliberate, specific choices rather than reaching for defaults.

Non-negotiables for this project:
- **Dark and light modes both first-class**, toggled from Settings and persisted. Define every color as a token in `tokens.css` and flip via a `[data-theme]` attribute on `<html>`. No hardcoded hex outside `tokens.css`.
- **The streak is the signature.** The app is named after it — the streak counter should be the most visually considered element in the product, not a number in a corner.
- Type: pair a characterful display face with a clean body face, and use a tabular/monospaced face for all numbers (P&L, R:R, amounts, streak counts). Numbers must align in columns.
- Green/red for P&L is expected in a trading journal — keep it, but don't let it become the whole palette.
- Avoid the AI-default looks: cream + serif + terracotta; near-black + acid green; broadsheet hairline rules.

Quality floor, not negotiable: responsive to mobile, visible keyboard focus, `prefers-reduced-motion` respected, forms usable with keyboard only.

**Mobile: it must feel like an installed app, not a web page.** Check every change on an iPhone, or at 375px and 390px with touch emulation:
- **No zoom.** Every page's viewport meta is `width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover`, and `html` has `touch-action: manipulation`. On touch screens every input, select and textarea is at least `--text-field-touch` (16px); below that, iPhone Safari zooms in on focus and stays zoomed. That rule sits at the very end of `components.css`, so no field rule loaded after it can undercut it. Never give a field a smaller size on touch screens.
- **No sideways scrolling.** `document.documentElement.scrollWidth` must equal the window width on every page. Fix overflow at its source: long rows (the nav, tables, the heatmap) scroll inside their own `overflow-x: auto` box. Decorations stay inside the page's width, and iPhone Safari ignores `overflow: hidden` on `<body>` for panning. `overflow-x: clip` on `html` and `body` is only a safety net. Use `clip`, never `hidden`, which would break `position: sticky`. The nav scrolls inside its own row at every width (tabs tighten between 641 and 1360px), so the controls after it never leave a laptop screen either.
- **No rubber-band bounce.** `overscroll-behavior: none` on `html` and `body`. Every inner scroller (chat thread, planner hours, modals, nav, tables) gets `overscroll-behavior: contain` (`-x` for the horizontal ones), so reaching its end doesn't move the page.
- **Safe areas.** With `viewport-fit=cover` and the `black-translucent` status bar, the app runs under the notch and the home bar. Pad with the `--safe-top/right/bottom/left` tokens (`env(safe-area-inset-*)`): the top bar's background runs behind the status bar while its contents start below it, page bottoms and toasts clear the home bar, and pages without a top bar (login, profile picker) pad their own edges. `--topbar-row` is the bar's own row height. `--topbar-height` is the whole bar, notch included, and ui.js overwrites it with the measured height. Pin things below the bar with `--topbar-height`; never size the bar from it.
- **Text on phones wraps rather than truncating to nothing.** Habit names take up to two lines (line-clamp 2) before an ellipsis.

**Copy rules:** active voice, sentence case, plain verbs. Buttons say what happens ("Log trade", not "Submit"), and the confirmation matches the button ("Trade logged"). Errors say what went wrong and how to fix it. Empty states invite an action ("No trades yet. Log your first one." with the button right there), never just "No data".

---

## 8. Build order

1. Supabase project, schema, RLS policies. Confirm the anon key reads nothing before touching UI.
2. `tokens.css` + `base.css` + `components.css` — the design system first, so pages are assembled from it.
3. Auth: login → session guard → profile picker.
4. Habits (simplest section, proves the data flow end to end).
5. Finances.
6. Trading — table and form first, charts second.
7. Settings.
8. Pass over empty states, loading states, and error states across all pages.
9. Mobile pass.

---

## 9. Working conventions

- Ask before adding a dependency. The answer is usually no.
- **Tests never touch the real database.** Browser tests load `<page>-test.html` from a local test server whose import map swaps `js/supabase.js` for a fake client that talks to a throwaway local Postgres, with its own test profiles (named "Tester" and "Rival", never a real profile's name). Every test browser also blocks any request to `*.supabase.co` and reports it. Never point a test, a seed or a script at the live project, and never sign in to it from a test.
- Every Supabase call wrapped in try/catch, every failure surfaced as a toast — never a silent no-op or a bare `console.error`.
- Kindlekeep gold, gems, buildings, heroes, rewards and raids change only through the `game_*` Postgres functions. Never add a write policy to a game table, and never compute a payout in JS (the raid bar's "up to" is a preview; the server decides).
- Kindlekeep campaign payouts are `BALANCE.campaign.rewards`, mirrored in `game_campaign_rules` and paid only by `game_campaign_finish`; never compute a payout in JS. Levels come from seeds (`keep-levels.js`): change a generator number and every level changes for both profiles, so re-run the bot (every level of a world must stay winnable). A campaign battle is stopped only through `stopLevel()`/`close()`, and after one the app's screens are restored synchronously, before any request. Kindlekeep canvases follow the memory rules above: sizes through `canvasScale`/`fitScale`, zeroed before they're dropped, effects through `fx()`. Kindlekeep art is one drawing function per object (a character in `DRAW`, a building in `ART`, a campaign effect in `drawEffect`), colours from `--keep-*` tokens only.
- **Game events go to the bell, never the chat.** Anything automatic (a move, a raid, a score, a chest) is a `game_notifications` row (`notify()` from the app, `game__notify` in SQL); `messages` holds only what people type. Polling for game data is never faster than every 30 seconds, and saves happen on events, not per frame.
- Kindlekeep's rivalry (trophies, leagues, seasons, shields, revenge, achievements) and real life's pay are `BALANCE.rivalry` and `BALANCE.life`, mirrored whole in `game_rivalry_rules`: change both, bump `rivalry.version`, re-run `sql/2026-12-kindlekeep-rivalry.sql`. The functions in that file replace older versions (`game_attack_start`, `game_attack_finish`, `game_mark_defenses_seen`, `game_claim_habit`, `game_claim_task`, `game__wallet`), so **after re-running any older game file, re-run the rivalry file too**, or those functions go back to their old selves. `sql/2026-12-kindlekeep-defenders.sql` in turn replaces `game__ensure`, `game_attack_start`, `game_attack_finish`, the raid rules row and the building catalogue: it runs after every older file, and `sql/2026-12-kindlekeep-village.sql` (which replaces `game__fits`, `game__ensure`, `game__starter_defenses` and the raid rules' plot and version) runs after it. `sql/2026-12-kindlekeep-limits.sql` (the limit trigger) and `sql/2026-12-kindlekeep-overlaps.sql` (the overlap fix and trigger) replace no function and can run any time after them. The land's numbers are `BALANCE.land`, mirrored in `game_land_rules`, and the keep's economy (builders, the blacksmith) is `BALANCE.keep`, mirrored in `game_keep_rules`: change both and bump their `version`. The village migration also replaces `game_build` and `game_upgrade` (the keep's builders, the blacksmith's discount).
- Wild lands' numbers are `BALANCE.wild`, mirrored whole in `game_wild_rules`: change both (`node tools/wild-rules.mjs`), bump `wild.version`, run `node tests/wild-sim.mjs` (every camp valid, every tier on its aim) and re-run `sql/2026-12-kindlekeep-wild.sql`, which runs after the raids file. The generator (`keep-wild.js`) and the server's `game__wild_spec`/`game__wild_power` must agree: never change one without the other. Wild lands pay only through `game_wild_finish`; never compute a payout in JS (the map's and the HUD's gold are previews).
- Raid targeting must stay by walking distance with a watchdog: after any change to `keep-sim.js` or `BALANCE`, run `node tests/raid-sim.mjs` (every hero must reach a walled town hall with no troop idle for a second, replays must match, the rules row must match) and `node tests/raid-balance.mjs` (every row in its aim: careless 0-1 stars, sensible 1-2, smart 2-3). `sql/2026-12-kindlekeep-raids.sql` replaces `game_attack_start`, `game_attack_finish` and the raid rules row, so it runs after every other Kindlekeep file (re-run it after re-running any of them).
- The village (`keep-life.js`) is drawing and behaviour only: its numbers are `BALANCE.village`, it makes no canvases, and anything it learns from the server comes through `game_village` on the existing 30-second beat. One small function per drawing (`drawCart`, `drawForge`, `drawStatue`…), colours from the palette.
- Kindlekeep combat numbers live only in `BALANCE` (`js/keep-balance.js`). The raid rules the server checks are mirrored in `game_battle_rules`: change both together, and bump `BALANCE.version` when old replays would change. `keep-sim.js` stays deterministic: no `Math.random`, no trigonometry, no frame-time maths.
- Every list has a defined empty state and loading state before it ships.
- Currency: **one currency per section, fixed.** Trading is entered and stored in **USD**; finances in **MAD**. Neither form offers a choice, and nothing is converted on save. The top-bar toggle (Auto / MAD / USD) is display only — it converts on the fly and must never write to the database; "Auto" is the default and shows each section in its own currency. Every page calls `useCurrency('trading' | 'finances')` once, then formats through the `ui.js` helpers (`formatMoney`, `formatSignedMoney`, `compactMoney`, `compactNumber`), never a bare `Intl.NumberFormat`. The single stored rate means **MAD per 1 USD**.
- Dates: ISO `YYYY-MM-DD` in the database, localized on display.
- Never commit the Supabase URL/key inline in HTML — keep them in `js/supabase.js` only.
- Comment the *why*, not the *what*.
