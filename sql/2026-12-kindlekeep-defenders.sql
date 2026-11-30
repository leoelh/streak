-- ====================================================================
-- 2026-12 — Kindlekeep: defenders
-- Guards and guard posts, a hero kept home, eight new heroes, new
-- defences (crossbow, watchtower, bomb trap, tar pit), wood / stone /
-- iron walls, heroes' specials in raids, and raids that aren't easy.
--
-- Run this whole file once in the Supabase SQL editor, AFTER
-- 2026-12-kindlekeep-rivalry.sql and 2026-12-kindlekeep-village-and-replays.sql.
-- Safe to run again.
--
-- It replaces game__ensure, game_attack_start and game_attack_finish, and
-- rewrites the raid rules row and the building catalogue. So AFTER
-- RE-RUNNING ANY OLDER GAME FILE (the rivalry file included), RE-RUN THIS
-- ONE TOO, last.
--
-- Like every game table, the new ones can be read by anyone signed in and
-- written by no one: the functions below are the only way in.
--
-- What changes:
--   1. Eight heroes join the chests (and the streak chests' "one you don't
--      have yet"): Wall Breaker, Shield Maiden, Healer Monk, Fire Mage,
--      Beast Tamer, Sky Rider, Frost Witch, Stone Golem.
--   2. New buildings: guard post (houses guards), watchtower, crossbow
--      tower, bomb trap, tar pit. Each unlocks at a town hall level; walls
--      are wood (levels 1-2), stone (3-4) and iron (5), and every town hall
--      allows far more of them.
--   3. Guards: trained with gold at a guard post (game_train_guard), one at
--      a time per post. A guard killed in a raid is gone and must be
--      trained again. Kinds unlock by town hall: Spearman (1), Archer guard
--      (2), Knight guard (3).
--   4. A home defender: one hero who stays home (game_set_home_hero) and
--      fights on your keep when you're raided. It can't join your raids.
--   5. Every keep gets, free and once, an archer tower, a cannon, a guard
--      post with three spearmen and a ring of walls round them (new keeps
--      start with them; existing keeps get whatever they're missing).
--   6. Raids: troops land only 2+ tiles from any building (hidden traps
--      aside), energy starts at 4 and refills at 0.2 a second, one star
--      needs 60%, and each hero's special (once a raid, after it charges)
--      is checked here. Raid rules version 2: MIRRORS BALANCE in
--      js/keep-balance.js (serverRules()).
-- ====================================================================


-- --------------------------------------------------------------------
-- 1. Heroes
-- --------------------------------------------------------------------
insert into public.game_character_types (key, rarity, sort) values
  ('wallbreaker', 'common', 11),
  ('shieldmaiden', 'rare', 12),
  ('monk', 'rare', 13),
  ('firemage', 'epic', 14),
  ('tamer', 'epic', 15),
  ('skyrider', 'epic', 16),
  ('frostwitch', 'legendary', 17),
  ('stonegolem', 'legendary', 18)
on conflict (key) do update set rarity = excluded.rarity, sort = excluded.sort;


-- --------------------------------------------------------------------
-- 2. Buildings: types, levels, limits. Upserted: running the file again
-- rebalances. Combat numbers (health, damage, range) are BALANCE.buildings
-- in js/keep-balance.js; the hitpoints/damage/range columns stay unread.
-- capacity is the gold a vault, the town hall or a mine holds, and the
-- number of guards a guard post houses.
-- --------------------------------------------------------------------
insert into public.game_building_types (type, name, width, height, max_level, sort) values
  ('townhall',   'Town hall',      4, 4, 5, 1),
  ('goldmine',   'Gold mine',      2, 2, 5, 2),
  ('vault',      'Vault',          2, 2, 5, 3),
  ('guardpost',  'Guard post',     2, 2, 5, 4),
  ('archer',     'Archer tower',   2, 2, 5, 5),
  ('cannon',     'Cannon',         2, 2, 5, 6),
  ('watchtower', 'Watchtower',     2, 2, 3, 7),
  ('crossbow',   'Crossbow tower', 2, 2, 3, 8),
  ('magetower',  'Mage tower',     2, 2, 3, 9),
  ('wall',       'Wall',           1, 1, 5, 10),
  ('trap',       'Spike trap',     1, 1, 3, 11),
  ('bombtrap',   'Bomb trap',      1, 1, 3, 12),
  ('tarpit',     'Tar pit',        2, 2, 3, 13)
on conflict (type) do update set
  name = excluded.name, width = excluded.width, height = excluded.height,
  max_level = excluded.max_level, sort = excluded.sort;

insert into public.game_building_levels
  (type, level, cost, build_seconds, town_hall, hitpoints, damage, range, gold_per_hour, capacity)
values
  ('guardpost', 1,   200,    60, 1,  800, 0, 0, 0, 3),
  ('guardpost', 2,   600,   900, 2, 1000, 0, 0, 0, 4),
  ('guardpost', 3,  1500,  3600, 3, 1250, 0, 0, 0, 5),
  ('guardpost', 4,  3800, 14400, 4, 1550, 0, 0, 0, 6),
  ('guardpost', 5,  8500, 36000, 5, 1900, 0, 0, 0, 7),

  ('watchtower', 1,   700,   600, 2,  650, 0, 6.0, 0, 0),
  ('watchtower', 2,  1800,  3600, 3,  800, 0, 6.5, 0, 0),
  ('watchtower', 3,  4200, 14400, 4, 1000, 0, 7.0, 0, 0),

  ('crossbow', 1,  2400,  3600, 3,  850, 0, 8.0, 0, 0),
  ('crossbow', 2,  5200, 14400, 4, 1050, 0, 8.5, 0, 0),
  ('crossbow', 3, 10500, 36000, 5, 1300, 0, 9.0, 0, 0),

  ('bombtrap', 1,   400,     0, 3, 1, 0, 0, 0, 0),
  ('bombtrap', 2,   900,   900, 4, 1, 0, 0, 0, 0),
  ('bombtrap', 3,  2000,  3600, 5, 1, 0, 0, 0, 0),

  ('tarpit', 1,   350,   300, 2, 1, 0, 0, 0, 0),
  ('tarpit', 2,   900,  1800, 3, 1, 0, 0, 0, 0),
  ('tarpit', 3,  2200,  7200, 4, 1, 0, 0, 0, 0),

  -- walls: wood, wood, stone, stone, iron
  ('wall', 1,   25, 0, 1,  650, 0, 0, 0, 0),
  ('wall', 2,   75, 0, 2, 1000, 0, 0, 0, 0),
  ('wall', 3,  200, 0, 3, 1500, 0, 0, 0, 0),
  ('wall', 4,  500, 0, 4, 2200, 0, 0, 0, 0),
  ('wall', 5, 1500, 0, 5, 3500, 0, 0, 0, 0)
on conflict (type, level) do update set
  cost = excluded.cost, build_seconds = excluded.build_seconds, town_hall = excluded.town_hall,
  hitpoints = excluded.hitpoints, damage = excluded.damage, range = excluded.range,
  gold_per_hour = excluded.gold_per_hour, capacity = excluded.capacity;

insert into public.game_building_limits (type, town_hall, max_count)
select l.type, th.level, (l.counts)[th.level]
from (values
  ('townhall',   array[1, 1, 1, 1, 1]),
  ('goldmine',   array[1, 2, 3, 3, 4]),
  ('vault',      array[1, 1, 2, 2, 3]),
  ('guardpost',  array[1, 1, 2, 2, 3]),
  ('archer',     array[1, 1, 2, 3, 3]),
  ('cannon',     array[1, 1, 2, 2, 3]),
  ('watchtower', array[0, 1, 1, 2, 2]),
  ('crossbow',   array[0, 0, 1, 1, 2]),
  ('magetower',  array[0, 0, 1, 1, 2]),
  ('wall',       array[40, 60, 80, 100, 130]),
  ('trap',       array[0, 2, 4, 6, 8]),
  ('bombtrap',   array[0, 0, 2, 3, 4]),
  ('tarpit',     array[0, 1, 1, 2, 2])
) as l(type, counts)
cross join generate_series(1, 5) as th(level)
on conflict (type, town_hall) do update set max_count = excluded.max_count;


-- --------------------------------------------------------------------
-- 3. Guards. What they cost, how long they train and the town hall each
-- needs; how they fight is BALANCE.guards in js/keep-balance.js.
-- One row per guard. ready_at is when its training ends (a guard post
-- trains one at a time); a guard is on duty once that has passed. A guard
-- killed in a raid is deleted, so its place at the post is free again.
-- --------------------------------------------------------------------
create table if not exists public.game_guard_types (
  kind           text primary key,
  name           text not null,
  town_hall      integer not null check (town_hall >= 1),
  cost           integer not null check (cost >= 0),
  train_seconds  integer not null check (train_seconds >= 0),
  sort           integer not null default 0
);

insert into public.game_guard_types (kind, name, town_hall, cost, train_seconds, sort) values
  ('spearman',    'Spearman',     1,  60,  60, 1),
  ('archerguard', 'Archer guard', 2,  90, 120, 2),
  ('knightguard', 'Knight guard', 3, 180, 300, 3)
on conflict (kind) do update set
  name = excluded.name, town_hall = excluded.town_hall, cost = excluded.cost,
  train_seconds = excluded.train_seconds, sort = excluded.sort;

create table if not exists public.game_guards (
  id          uuid primary key default gen_random_uuid(),
  profile_id  uuid not null references public.profiles(id) on delete cascade,
  post        uuid not null references public.game_buildings(id) on delete cascade,
  kind        text not null references public.game_guard_types(kind),
  ready_at    timestamptz not null default now(),
  created_at  timestamptz not null default now()
);

create index if not exists idx_game_guards_profile on public.game_guards (profile_id);
create index if not exists idx_game_guards_post on public.game_guards (post);

-- 4. The hero kept home to defend, and what a raid met and killed.
alter table public.game_profiles add column if not exists home_hero text references public.game_character_types(key);
alter table public.game_attacks add column if not exists defenders jsonb not null default '[]'::jsonb;
alter table public.game_attacks add column if not exists fallen jsonb not null default '[]'::jsonb;

-- Read for anyone signed in, write for no one.
do $$
declare
  t text;
begin
  foreach t in array array['game_guard_types', 'game_guards'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_read', t);
    execute format('create policy %I on public.%I for select to authenticated using (true)', t || '_read', t);
  end loop;
end $$;


-- --------------------------------------------------------------------
-- 6. The raid rules, version 2. MIRRORS serverRules() in
-- js/keep-balance.js: energy in thousandths; charge is how many ticks
-- after a hero's first drop its special may be used.
-- --------------------------------------------------------------------
insert into public.game_battle_rules (id, rules) values (1, '{
  "version": 2,
  "ticks_per_second": 20,
  "battle_seconds": 150,
  "energy_start": 4000,
  "energy_max": 10000,
  "energy_regen_per_tick": 10,
  "hand_size": 4,
  "deck_max": 8,
  "plot": 20,
  "margin": 3,
  "no_drop": 2,
  "star_percent": 60,
  "attacks_per_day": 3,
  "attack_minutes": 10,
  "vault_loot_percent": 20,
  "mine_loot_percent": 50,
  "defender_floor": 200,
  "energy": {
    "knight": 3000, "archer": 3000, "scout": 2000, "rogue": 3000, "bomber": 4000,
    "healer": 4000, "giant": 5000, "wizard": 5000, "ram": 5000, "golem": 8000,
    "shieldmaiden": 4000, "firemage": 5000, "wallbreaker": 2000, "monk": 3000,
    "tamer": 5000, "skyrider": 5000, "frostwitch": 6000, "stonegolem": 8000
  },
  "charge": {
    "knight": 160, "archer": 160, "scout": 120, "rogue": 120, "bomber": 200,
    "healer": 200, "giant": 200, "wizard": 200, "ram": 160, "golem": 240,
    "shieldmaiden": 160, "firemage": 200, "wallbreaker": 0, "monk": 200,
    "tamer": 200, "skyrider": 160, "frostwitch": 200, "stonegolem": 240
  }
}'::jsonb)
on conflict (id) do update set rules = excluded.rules, updated_at = now();


-- ====================================================================
-- 5. Starter defences: an archer tower, a cannon and a guard post next to
-- the town hall, three spearmen, and a ring of walls round the lot. Once
-- per keep (the ledger row 'starter' / 'defenses'), and only what's
-- missing: a keep that already has an archer tower keeps its own.
-- Placed where the starter keep has them (archer tower up-left of the
-- town hall, cannon up-right, guard post down-left), or at the nearest
-- free spot. Walls go only on free tiles, within the town hall's limit.
-- ====================================================================
create or replace function public.game__starter_defenses(p_profile uuid)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_th public.game_buildings%rowtype;
  v_level integer;
  v_new integer;
  v_type text;
  v_dx integer;
  v_dy integer;
  v_x integer;
  v_y integer;
  v_post uuid;
  v_minx integer;
  v_miny integer;
  v_maxx integer;
  v_maxy integer;
  v_walls integer;
  v_limit integer;
  v_tile record;
begin
  select * into v_th from public.game_buildings where profile_id = p_profile and type = 'townhall' limit 1;
  if v_th.id is null then
    return;
  end if;
  insert into public.game_rewards (profile_id, source, source_id, date, gold, gems, contents)
  values (p_profile, 'starter', 'defenses', date '2000-01-01', 0, 0,
          jsonb_build_object('buildings', jsonb_build_array('archer', 'cannon', 'guardpost'), 'guards', 3))
  on conflict do nothing;
  get diagnostics v_new = row_count;
  if v_new = 0 then
    return;
  end if;
  v_level := greatest(v_th.level, 1);
  v_minx := v_th.x; v_miny := v_th.y; v_maxx := v_th.x + 3; v_maxy := v_th.y + 3;

  foreach v_type in array array['archer', 'cannon', 'guardpost'] loop
    if not exists (select 1 from public.game_buildings where profile_id = p_profile and type = v_type) then
      v_dx := case v_type when 'cannon' then 4 else -2 end;
      v_dy := case v_type when 'guardpost' then 4 else -2 end;
      select gx, gy into v_x, v_y
      from generate_series(0, 18) gx cross join generate_series(0, 18) gy
      where public.game__fits(p_profile, v_type, gx, gy)
      order by abs(gx - (v_th.x + v_dx)) + abs(gy - (v_th.y + v_dy)), gy, gx
      limit 1;
      if v_x is not null then
        insert into public.game_buildings (profile_id, type, level, x, y)
        values (p_profile, v_type, 1, v_x, v_y);
        v_minx := least(v_minx, v_x); v_miny := least(v_miny, v_y);
        v_maxx := greatest(v_maxx, v_x + 1); v_maxy := greatest(v_maxy, v_y + 1);
      end if;
    end if;
  end loop;

  -- Three spearmen at the (first) guard post, on duty at once.
  select id into v_post from public.game_buildings
   where profile_id = p_profile and type = 'guardpost' order by created_at, id limit 1;
  if v_post is not null then
    insert into public.game_guards (profile_id, post, kind, ready_at)
    select p_profile, v_post, 'spearman', now() from generate_series(1, 3);
  end if;

  -- The ring: one tile outside the town hall and the new defences.
  v_minx := greatest(v_minx - 1, 0); v_miny := greatest(v_miny - 1, 0);
  v_maxx := least(v_maxx + 1, 19); v_maxy := least(v_maxy + 1, 19);
  select count(*) into v_walls from public.game_buildings where profile_id = p_profile and type = 'wall';
  select max_count into v_limit from public.game_building_limits where type = 'wall' and town_hall = v_level;
  for v_tile in
    select gx as x, gy as y
    from generate_series(v_minx, v_maxx) gx cross join generate_series(v_miny, v_maxy) gy
    where gx in (v_minx, v_maxx) or gy in (v_miny, v_maxy)
    order by gy, gx
  loop
    exit when v_walls >= coalesce(v_limit, 0);
    if public.game__fits(p_profile, 'wall', v_tile.x, v_tile.y) then
      insert into public.game_buildings (profile_id, type, level, x, y) values (p_profile, 'wall', 1, v_tile.x, v_tile.y);
      v_walls := v_walls + 1;
    end if;
  end loop;
end;
$$;

-- The wallet, the town hall, the two starter heroes and now the starter
-- defences, the first time a profile plays. Does nothing after that
-- (the starter defences have their own once-only ledger row).
create or replace function public.game__ensure(p_profile uuid, p_timezone text default null)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_tz text := 'Africa/Casablanca';
  v_created integer;
begin
  if p_timezone is not null then
    begin
      perform now() at time zone p_timezone;   -- throws for a name Postgres doesn't know
      v_tz := p_timezone;
    exception when others then
      v_tz := 'Africa/Casablanca';
    end;
  end if;

  insert into public.game_profiles (profile_id, gold, gems, timezone)
  values (p_profile, 500, 20, v_tz)
  on conflict (profile_id) do nothing;
  get diagnostics v_created = row_count;
  if v_created = 0 then
    return;
  end if;

  insert into public.game_buildings (profile_id, type, level, x, y)
  values (p_profile, 'townhall', 1, 8, 8);

  insert into public.game_characters (profile_id, character) values
    (p_profile, 'knight'), (p_profile, 'archer')
  on conflict do nothing;

  insert into public.game_rewards (profile_id, source, source_id, date, gold, gems, contents)
  values (p_profile, 'starter', '', public.game__today(p_profile), 500, 20,
          jsonb_build_object('characters', jsonb_build_array('knight', 'archer')))
  on conflict do nothing;

  perform public.game__starter_defenses(p_profile);
end;
$$;

-- Keeps that already exist get theirs now.
select public.game__starter_defenses(profile_id) from public.game_profiles;


-- ====================================================================
-- Training guards, and the hero kept home.
-- ====================================================================

-- Trains a guard at a guard post: the kind must be unlocked by the town
-- hall, the post must have room, and it costs gold. A post trains one at a
-- time, so this one starts when the last one still training is done.
-- Returns { guard, wallet }.
create or replace function public.game_train_guard(p_profile uuid, p_post uuid, p_kind text)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_post public.game_buildings%rowtype;
  v_type public.game_guard_types%rowtype;
  v_cap integer;
  v_count integer;
  v_gold integer;
  v_start timestamptz;
  v_row public.game_guards%rowtype;
begin
  perform public.game__ensure(p_profile, null);
  perform public.game__settle(p_profile);
  select * into v_post from public.game_buildings
   where id = p_post and profile_id = p_profile and type = 'guardpost' for update;
  if v_post.id is null then
    raise exception 'That guard post isn''t yours.';
  end if;
  if v_post.level < 1 then
    raise exception 'The guard post is still being built.';
  end if;
  select * into v_type from public.game_guard_types where kind = p_kind;
  if v_type.kind is null then
    raise exception 'There''s no such guard.';
  end if;
  if v_type.town_hall > public.game__town_hall(p_profile) then
    raise exception '% need a level % town hall.', v_type.name || 's', v_type.town_hall;
  end if;
  select capacity into v_cap from public.game_building_levels where type = 'guardpost' and level = v_post.level;
  select count(*) into v_count from public.game_guards where post = p_post;
  if v_count >= coalesce(v_cap, 0) then
    raise exception 'This guard post is full (% guards). Upgrade it to house more.', v_cap;
  end if;
  select gold into v_gold from public.game_profiles where profile_id = p_profile for update;
  if v_gold < v_type.cost then
    raise exception 'You need % more gold.', v_type.cost - v_gold;
  end if;
  update public.game_profiles set gold = gold - v_type.cost, updated_at = now() where profile_id = p_profile;
  select greatest(now(), coalesce(max(ready_at), now())) into v_start from public.game_guards where post = p_post;
  insert into public.game_guards (profile_id, post, kind, ready_at)
  values (p_profile, p_post, p_kind, v_start + make_interval(secs => v_type.train_seconds))
  returning * into v_row;
  return jsonb_build_object('guard', to_jsonb(v_row), 'wallet', public.game__wallet(p_profile));
end;
$$;

-- Keeps one hero home to defend (null brings it back to the army). While
-- it's home it can't join a raid.
create or replace function public.game_set_home_hero(p_profile uuid, p_hero text)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform public.game__ensure(p_profile, null);
  if p_hero is not null and not exists (
    select 1 from public.game_characters where profile_id = p_profile and character = p_hero) then
    raise exception 'You haven''t found that hero yet.';
  end if;
  update public.game_profiles set home_hero = p_hero, updated_at = now() where profile_id = p_profile;
  return jsonb_build_object('home_hero', p_hero);
end;
$$;


-- ====================================================================
-- Raids. As in the rivalry file, plus: the home hero can't be in your own
-- deck; the defender's guards on duty and home hero are snapshotted with
-- the keep; drops must be clear of every building; specials are checked;
-- one star needs star_percent; guards killed in the raid are gone.
-- ====================================================================

create or replace function public.game_attack_start(p_attacker uuid, p_defender uuid, p_deck jsonb, p_revenge_of uuid default null)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_rules jsonb;
  v_rv jsonb := public.game__rrules()->'rivalry';
  v_name text;
  v_gold integer;
  v_shield timestamptz;
  v_tz text;
  v_count integer;
  v_keys text[];
  v_deck jsonb;
  v_layout jsonb;
  v_defenders jsonb;
  v_home text;
  v_home_level integer;
  v_mines integer;
  v_vault integer;
  v_orig public.game_attacks%rowtype;
  v_row public.game_attacks%rowtype;
begin
  if p_attacker = p_defender then
    raise exception 'You can''t raid your own keep.';
  end if;
  select rules into v_rules from public.game_battle_rules where id = 1;
  select name into v_name from public.profiles where id = p_defender;
  perform public.game__ensure(p_attacker, null);

  -- One raid at a time per defender: lock their wallet row for the check.
  select gold, shield_until into v_gold, v_shield from public.game_profiles where profile_id = p_defender for update;
  if v_gold is null then
    raise exception '% hasn''t started a keep yet.', coalesce(v_name, 'They');
  end if;

  update public.game_attacks set status = 'abandoned', finished_at = now()
   where status = 'active'
     and (attacker = p_attacker
          or created_at < now() - make_interval(mins => (v_rules->>'attack_minutes')::integer));

  if exists (select 1 from public.game_attacks where defender = p_defender and status = 'active') then
    raise exception 'Someone is raiding % right now. Try again in a few minutes.', v_name;
  end if;

  if p_revenge_of is not null then
    select * into v_orig from public.game_attacks where id = p_revenge_of for update;
    if v_orig.id is null or v_orig.status <> 'finished' or v_orig.defender <> p_attacker or v_orig.attacker <> p_defender then
      raise exception 'That isn''t a raid you can take revenge for.';
    end if;
    if v_orig.revenge_of is not null then
      raise exception 'A revenge can''t be answered with another one.';
    end if;
    if v_orig.revenge_attack is not null then
      raise exception 'You''ve already taken revenge for that raid.';
    end if;
    if v_orig.stars < 1 then
      raise exception 'That raid didn''t get a star, so there''s nothing to take back.';
    end if;
    if v_orig.finished_at < now() - make_interval(hours => (v_rv->'revenge'->>'hours')::integer) then
      raise exception 'Revenge lasts % hours, and that raid is older.', v_rv->'revenge'->>'hours';
    end if;
  else
    if v_shield > now() then
      raise exception '% is shielded for %. Try again then.', v_name, public.game__span(v_shield - now());
    end if;
    select timezone into v_tz from public.game_profiles where profile_id = p_attacker;
    select count(*) into v_count from public.game_attacks
     where attacker = p_attacker and revenge_of is null
       and (created_at at time zone v_tz)::date = public.game__today(p_attacker);
    if v_count >= (v_rules->>'attacks_per_day')::integer then
      raise exception 'That''s all % raids for today. More tomorrow.', (v_rules->>'attacks_per_day');
    end if;
  end if;

  -- The deck: distinct cards the attacker owns, in the order given, and
  -- not the hero they keep home.
  if jsonb_typeof(p_deck) <> 'array' then
    raise exception 'Choose at least one hero for your army.';
  end if;
  v_keys := array(select jsonb_array_elements_text(p_deck));
  if cardinality(v_keys) < 1 or cardinality(v_keys) > (v_rules->>'deck_max')::integer then
    raise exception 'An army has 1 to % heroes.', v_rules->>'deck_max';
  end if;
  if (select count(distinct k) from unnest(v_keys) k) <> cardinality(v_keys) then
    raise exception 'Each hero can be in the army once.';
  end if;
  select home_hero into v_home from public.game_profiles where profile_id = p_attacker;
  if v_home is not null and v_home = any(v_keys) then
    raise exception 'The hero guarding your keep can''t join a raid. Bring them back on the Heroes screen first.';
  end if;
  select jsonb_agg(jsonb_build_object('key', d.key, 'level', c.level) order by d.ord)
    into v_deck
  from unnest(v_keys) with ordinality as d(key, ord)
  join public.game_characters c on c.profile_id = p_attacker and c.character = d.key;
  if v_deck is null or jsonb_array_length(v_deck) <> cardinality(v_keys) then
    raise exception 'Your army can only use heroes you''ve found.';
  end if;

  -- The base as it stands: finished buildings only, at their current level.
  perform public.game__settle(p_defender);
  select jsonb_agg(jsonb_build_object(
           'id', b.id, 'type', b.type, 'level', b.level, 'x', b.x, 'y', b.y,
           'w', t.width, 'h', t.height,
           'stock', case when b.type = 'goldmine' then public.game__mine_stock(b.id) else 0 end)
         order by b.created_at, b.id)
    into v_layout
  from public.game_buildings b
  join public.game_building_types t on t.type = b.type
  where b.profile_id = p_defender and b.level >= 1;

  -- Who defends it: guards on duty at finished posts, and the hero kept home.
  select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'kind', g.kind, 'post', g.post) order by g.created_at, g.id), '[]'::jsonb)
    into v_defenders
  from public.game_guards g
  join public.game_buildings b on b.id = g.post
  where g.profile_id = p_defender and g.ready_at <= now() and b.level >= 1;
  select p.home_hero, c.level into v_home, v_home_level
  from public.game_profiles p
  left join public.game_characters c on c.profile_id = p.profile_id and c.character = p.home_hero
  where p.profile_id = p_defender;
  if v_home is not null and v_home_level is not null then
    v_defenders := v_defenders || jsonb_build_array(jsonb_build_object('id', 'hero', 'hero', v_home, 'level', v_home_level));
  end if;

  select coalesce(sum((e->>'stock')::integer), 0) into v_mines
  from jsonb_array_elements(v_layout) e where e->>'type' = 'goldmine';
  v_vault := floor(v_gold * (v_rules->>'vault_loot_percent')::numeric / 100)::integer;
  if p_revenge_of is not null then
    v_vault := greatest(v_vault, ceil(v_orig.gold_stolen * (100 + (v_rv->'revenge'->>'bonus_percent')::numeric) / 100)::integer);
  end if;
  v_vault := least(v_vault, greatest(v_gold - (v_rules->>'defender_floor')::integer, 0));

  -- Attacking drops your own shield (the app asked first).
  update public.game_profiles set shield_until = null, updated_at = now()
   where profile_id = p_attacker and shield_until is not null;

  insert into public.game_attacks
    (attacker, defender, seed, sim_version, layout, deck, defenders, defender_gold, loot_available, revenge_of)
  values
    (p_attacker, p_defender, floor(random() * 2147483647)::integer, (v_rules->>'version')::integer,
     coalesce(v_layout, '[]'::jsonb), v_deck, v_defenders, v_gold,
     v_vault + floor(v_mines * (v_rules->>'mine_loot_percent')::numeric / 100)::integer, p_revenge_of)
  returning * into v_row;

  if p_revenge_of is not null then
    update public.game_attacks set revenge_attack = v_row.id where id = p_revenge_of;
  end if;

  return jsonb_build_object('attack', to_jsonb(v_row), 'rules', v_rules);
end;
$$;


-- p_fallen: the guards the raid killed (ids from the snapshot). They're
-- gone from the defender's posts and must be trained again.
drop function if exists public.game_attack_finish(uuid, uuid, jsonb, jsonb, integer);
create or replace function public.game_attack_finish(p_attacker uuid, p_attack uuid, p_deploys jsonb, p_destroyed jsonb, p_ticks integer, p_fallen jsonb default '[]'::jsonb)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  a public.game_attacks%rowtype;
  r jsonb;
  rv jsonb := public.game__rrules()->'rivalry';
  v_energy bigint;
  v_max bigint;
  v_regen bigint;
  v_hand integer;
  v_last integer := 0;
  v_max_ticks integer;
  v_queue text[];
  v_pos integer;
  v_cost bigint;
  v_card text;
  v_tick integer;
  v_x numeric;
  v_y numeric;
  v_m numeric;
  v_p numeric;
  v_f numeric;
  v_nd numeric;
  v_played jsonb := '{}'::jsonb;
  v_used text[] := '{}';
  d jsonb;
  v_ids text[];
  v_fallen text[];
  v_countable integer;
  v_down integer;
  v_destruction integer;
  v_th boolean;
  v_stars integer;
  v_gold integer;
  v_vault integer;
  v_mines integer := 0;
  v_take integer;
  m jsonb;
  v_rate integer;
  v_cap integer;
  v_stolen integer;
  v_att_t integer;
  v_def_t integer;
  v_bonus integer;
  v_gain integer := 0;
  v_dgain integer := 0;
  v_shield_hours integer := 0;
  v_until timestamptz;
  v_revenge boolean;
begin
  select * into a from public.game_attacks where id = p_attack and attacker = p_attacker for update;
  if a.id is null then
    raise exception 'That raid doesn''t exist.';
  end if;
  if a.status <> 'active' then
    raise exception 'That raid is already over.';
  end if;
  select rules into r from public.game_battle_rules where id = 1;
  v_revenge := a.revenge_of is not null;

  if a.created_at < now() - make_interval(mins => (r->>'attack_minutes')::integer) then
    update public.game_attacks set status = 'abandoned', finished_at = now() where id = a.id;
    return jsonb_build_object('abandoned', true);
  end if;

  -- Replay the energy, the hand and the specials, entry by entry.
  v_energy := (r->>'energy_start')::bigint;
  v_max := (r->>'energy_max')::bigint;
  v_regen := (r->>'energy_regen_per_tick')::bigint;
  v_hand := (r->>'hand_size')::integer;
  v_max_ticks := (r->>'ticks_per_second')::integer * (r->>'battle_seconds')::integer;
  v_m := (r->>'margin')::numeric;
  v_p := (r->>'plot')::numeric;
  v_f := v_p + 2 * v_m;
  v_nd := coalesce((r->>'no_drop')::numeric, 0);
  v_queue := array(select e->>'key' from jsonb_array_elements(a.deck) with ordinality as x(e, ord) order by ord);

  if jsonb_typeof(p_deploys) <> 'array' or jsonb_array_length(p_deploys) > 500 then
    raise exception 'That raid''s record isn''t readable.';
  end if;
  for d in select value from jsonb_array_elements(p_deploys) loop
    v_card := d->>'card';
    v_tick := (d->>'tick')::integer;
    if v_tick is null or v_tick < v_last or v_tick > v_max_ticks or v_card is null then
      raise exception 'That raid''s record is out of order.';
    end if;
    v_energy := least(v_max, v_energy + (v_tick - v_last)::bigint * v_regen);
    v_last := v_tick;

    -- A hero's special: once, after its first drop and its charge.
    if coalesce((d->>'ability')::boolean, false) then
      if (r->'charge'->>v_card) is null then
        raise exception 'That hero has no special.';
      end if;
      if not (v_played ? v_card) then
        raise exception 'That raid used a special before its hero was on the field.';
      end if;
      if v_card = any(v_used) then
        raise exception 'That raid used a special twice.';
      end if;
      if v_tick < (v_played->>v_card)::integer + (r->'charge'->>v_card)::integer then
        raise exception 'That raid used a special before it had charged.';
      end if;
      v_used := v_used || v_card;
      continue;
    end if;

    v_x := (d->>'x')::numeric;
    v_y := (d->>'y')::numeric;
    if v_x is null or v_y is null then
      raise exception 'That raid''s record is out of order.';
    end if;
    v_pos := array_position(v_queue, v_card);
    if v_pos is null or v_pos > v_hand then
      raise exception 'That raid played a card that wasn''t in hand.';
    end if;
    v_cost := (r->'energy'->>v_card)::bigint;
    if v_cost is null or v_energy < v_cost then
      raise exception 'That raid spent energy it didn''t have.';
    end if;
    v_energy := v_energy - v_cost;
    v_queue := v_queue[1:v_pos - 1] || v_queue[v_pos + 1:] || v_card;
    if not v_played ? v_card then
      v_played := v_played || jsonb_build_object(v_card, v_tick);
    end if;
    -- On the field, and clear of every building the raider could see.
    if not (v_x between 0 and v_f and v_y between 0 and v_f) then
      raise exception 'That raid dropped troops off the field.';
    end if;
    if exists (
      select 1 from jsonb_array_elements(a.layout) e
      where e->>'type' not in ('trap', 'bombtrap')
        and (greatest(v_m + (e->>'x')::numeric - v_x, 0, v_x - (v_m + (e->>'x')::numeric + (e->>'w')::numeric)) ^ 2
           + greatest(v_m + (e->>'y')::numeric - v_y, 0, v_y - (v_m + (e->>'y')::numeric + (e->>'h')::numeric)) ^ 2)
            < v_nd * v_nd - 0.001
    ) then
      raise exception 'That raid dropped troops too close to the keep.';
    end if;
  end loop;

  if p_ticks is null or p_ticks < v_last or p_ticks > v_max_ticks then
    raise exception 'That raid''s record is out of order.';
  end if;

  -- What fell, checked against the snapshot.
  if jsonb_typeof(p_destroyed) <> 'array' then
    raise exception 'That raid''s record isn''t readable.';
  end if;
  v_ids := array(select distinct jsonb_array_elements_text(p_destroyed));
  if exists (select 1 from unnest(v_ids) i
             where not exists (select 1 from jsonb_array_elements(a.layout) e where e->>'id' = i)) then
    raise exception 'That raid destroyed buildings that weren''t there.';
  end if;
  if jsonb_array_length(p_deploys) = 0 and cardinality(v_ids) > 0 then
    raise exception 'Nothing was destroyed without troops.';
  end if;

  -- Which guards fell, checked against the snapshot (the home hero only rests).
  v_fallen := array(select distinct jsonb_array_elements_text(case when jsonb_typeof(p_fallen) = 'array' then p_fallen else '[]'::jsonb end));
  if exists (select 1 from unnest(v_fallen) i
             where i = 'hero' or not exists (select 1 from jsonb_array_elements(a.defenders) e where e->>'id' = i)) then
    raise exception 'That raid killed guards who weren''t there.';
  end if;
  if jsonb_array_length(p_deploys) = 0 then
    v_fallen := '{}';
  end if;

  select count(*) filter (where e->>'type' not in ('wall', 'trap', 'bombtrap', 'tarpit')),
         count(*) filter (where e->>'type' not in ('wall', 'trap', 'bombtrap', 'tarpit') and e->>'id' = any(v_ids)),
         coalesce(bool_or(e->>'type' = 'townhall' and e->>'id' = any(v_ids)), false)
    into v_countable, v_down, v_th
  from jsonb_array_elements(a.layout) e;
  v_destruction := case when v_countable = 0 then 0 else floor(100.0 * v_down / v_countable)::integer end;
  v_stars := (v_destruction >= coalesce((r->>'star_percent')::integer, 50))::integer + v_th::integer + (v_destruction = 100)::integer;

  -- Loot: as before.
  select gold, trophies into v_gold, v_def_t from public.game_profiles where profile_id = a.defender for update;
  v_vault := floor(a.defender_gold * (r->>'vault_loot_percent')::numeric / 100 * v_destruction / 100)::integer;
  if v_revenge and v_stars >= (rv->'revenge'->>'min_stars')::integer then
    select gold_stolen into v_stolen from public.game_attacks where id = a.revenge_of;
    v_vault := greatest(v_vault, ceil(coalesce(v_stolen, 0) * (100 + (rv->'revenge'->>'bonus_percent')::numeric) / 100)::integer);
  end if;
  v_vault := least(v_vault, greatest(v_gold - (r->>'defender_floor')::integer, 0));

  for m in select e from jsonb_array_elements(a.layout) e
           where e->>'type' = 'goldmine' and e->>'id' = any(v_ids) loop
    v_take := least(floor((m->>'stock')::integer * (r->>'mine_loot_percent')::numeric / 100)::integer,
                    coalesce(public.game__mine_stock((m->>'id')::uuid), 0));
    if v_take > 0 then
      select l.gold_per_hour, l.capacity into v_rate, v_cap
      from public.game_buildings b join public.game_building_levels l on l.type = b.type and l.level = b.level
      where b.id = (m->>'id')::uuid;
      update public.game_buildings
         set collected_at = greatest(collected_at, now() - make_interval(secs => v_cap * 3600.0 / v_rate))
                            + make_interval(secs => v_take * 3600.0 / v_rate)
       where id = (m->>'id')::uuid;
      v_mines := v_mines + v_take;
    end if;
  end loop;

  update public.game_profiles set gold = gold - v_vault, updated_at = now() where profile_id = a.defender;
  update public.game_profiles set gold = gold + v_vault + v_mines, updated_at = now() where profile_id = p_attacker;

  -- The guards who fell are gone; the post has room to train new ones.
  delete from public.game_guards where profile_id = a.defender and id::text = any(v_fallen);

  -- Trophies, as before.
  select trophies into v_att_t from public.game_profiles where profile_id = p_attacker;
  if jsonb_array_length(p_deploys) > 0 then
    if v_stars = 0 then
      v_gain := -(rv->'trophies'->>'fail_loss')::integer;
      v_dgain := (rv->'trophies'->>'defend_gain')::integer;
    else
      v_bonus := floor((v_def_t - v_att_t) * (rv->'trophies'->>'per_100_above')::numeric / 100 + 0.5)::integer;
      v_bonus := greatest(-(rv->'trophies'->>'bonus_cap')::integer, least((rv->'trophies'->>'bonus_cap')::integer, v_bonus));
      v_gain := greatest((rv->'trophies'->>'min_gain')::integer, (rv->'trophies'->'win'->>v_stars)::integer + v_bonus);
      v_dgain := -floor(v_gain * (rv->'trophies'->>'defender_loss_percent')::numeric / 100)::integer;
    end if;
    v_gain := public.game__trophies(p_attacker, v_gain);
    v_dgain := public.game__trophies(a.defender, v_dgain);
  end if;

  v_shield_hours := coalesce((rv->'shields'->'hours_by_stars'->>v_stars)::integer, 0);
  if v_shield_hours > 0 then
    v_until := public.game__shield(a.defender, v_shield_hours, false);
  end if;

  update public.game_attacks
     set status = 'finished',
         deploys = p_deploys,
         destroyed = to_jsonb(v_ids),
         fallen = to_jsonb(v_fallen),
         ticks = p_ticks,
         stars = v_stars,
         destruction = v_destruction,
         town_hall_destroyed = v_th,
         vault_stolen = v_vault,
         mine_stolen = v_mines,
         gold_stolen = v_vault + v_mines,
         trophies_delta = v_gain,
         defender_trophies_delta = v_dgain,
         shield_hours = v_shield_hours,
         finished_at = now()
   where id = a.id
  returning * into a;

  perform public.game__notify(a.defender, 'raid', jsonb_build_object(
    'attack', a.id, 'by', p_attacker, 'stars', v_stars, 'pct', v_destruction,
    'gold', a.gold_stolen, 'trophies', v_dgain, 'shield', v_shield_hours, 'revenge', v_revenge,
    'fallen', cardinality(v_fallen)), 'raid:' || a.id);
  if not v_revenge and v_stars >= 1 then
    perform public.game__notify(a.defender, 'revenge', jsonb_build_object(
      'attack', a.id, 'by', p_attacker, 'until', a.finished_at + make_interval(hours => (rv->'revenge'->>'hours')::integer)),
      'revenge:' || a.id);
  end if;

  perform public.game__achievements(p_attacker);
  perform public.game__achievements(a.defender);

  return jsonb_build_object('attack', to_jsonb(a), 'wallet', public.game__wallet(p_attacker),
    'defender_trophies', v_def_t + v_dgain);
end;
$$;


-- --------------------------------------------------------------------
-- Who may call what: the app (signed in) the public functions, nobody the
-- helpers.
-- --------------------------------------------------------------------
revoke execute on function public.game__starter_defenses(uuid) from public, anon, authenticated;
revoke execute on function public.game__ensure(uuid, text) from public, anon, authenticated;
revoke execute on function public.game_train_guard(uuid, uuid, text) from public, anon;
revoke execute on function public.game_set_home_hero(uuid, text) from public, anon;
revoke execute on function public.game_attack_start(uuid, uuid, jsonb, uuid) from public, anon;
revoke execute on function public.game_attack_finish(uuid, uuid, jsonb, jsonb, integer, jsonb) from public, anon;
grant execute on function public.game_train_guard(uuid, uuid, text) to authenticated;
grant execute on function public.game_set_home_hero(uuid, text) to authenticated;
grant execute on function public.game_attack_start(uuid, uuid, jsonb, uuid) to authenticated;
grant execute on function public.game_attack_finish(uuid, uuid, jsonb, jsonb, integer, jsonb) to authenticated;
