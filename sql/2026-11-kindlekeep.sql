-- ====================================================================
-- 2026-11 — Kindlekeep, round 1: the economy, real-life rewards,
-- characters and base building
--
-- Run this whole file once in the Supabase SQL editor before deploying
-- the new UI. Safe to run again: tables are created only if missing, the
-- catalogue rows are upserted (so re-running also applies a rebalance),
-- and every function is `create or replace`.
--
-- AFTER RE-RUNNING THIS FILE, RE-RUN 2026-12-kindlekeep-rivalry.sql: it
-- replaces game_claim_habit, game_claim_task and game__wallet with newer
-- versions (the habit shield), and this file would put the old ones back.
--
-- The one rule that sets these tables apart from the rest of the project:
-- the client may READ every game table, but may WRITE none of them.
-- Gold, gems, buildings, characters and the reward ledger change only
-- through the functions at the bottom of this file, which run as their
-- owner (security definer) and check the rules before they touch a row.
-- So the select policy is the usual `to authenticated using (true)`, and
-- there is deliberately no insert/update/delete policy at all.
--
-- That is what makes rewards impossible to farm: a habit pays only if
-- habit_entries really holds today's tick, and only once, because every
-- payout is a row in game_rewards under a unique key.
-- ====================================================================


-- --------------------------------------------------------------------
-- Wallet: one row per profile.
-- timezone fixes what "today" means for this profile's rewards. It is set
-- once, from the device, the first time the profile plays, and the reward
-- functions read it from here rather than trusting a date per call.
-- shield_until and trophies are for rounds 2 and 3 (raids, revenge).
-- --------------------------------------------------------------------
create table if not exists public.game_profiles (
  profile_id    uuid primary key references public.profiles(id) on delete cascade,
  gold          integer not null default 0 check (gold >= 0),
  gems          integer not null default 0 check (gems >= 0),
  trophies      integer not null default 0 check (trophies >= 0),
  timezone      text not null default 'Africa/Casablanca',
  shield_until  timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);


-- --------------------------------------------------------------------
-- Catalogue: the balance of the game, as data. The client reads these to
-- show costs and limits; the functions read the same rows to enforce them,
-- so the two can never disagree.
-- --------------------------------------------------------------------
create table if not exists public.game_building_types (
  type       text primary key,
  name       text not null,
  width      integer not null check (width between 1 and 6),
  height     integer not null check (height between 1 and 6),
  max_level  integer not null check (max_level >= 1),
  sort       integer not null default 0
);

-- One row per (type, level): what reaching that level costs and gives.
-- town_hall is the town hall level needed to build or upgrade to it.
-- damage is per second for towers, per trigger for traps.
-- range is in tiles. capacity is the gold a vault (or the town hall) holds,
-- or the gold a mine can hold before it has to be collected.
create table if not exists public.game_building_levels (
  type           text not null references public.game_building_types(type) on delete cascade,
  level          integer not null check (level >= 1),
  cost           integer not null check (cost >= 0),
  build_seconds  integer not null check (build_seconds >= 0),
  town_hall      integer not null check (town_hall >= 1),
  hitpoints      integer not null default 0,
  damage         integer not null default 0,
  range          numeric not null default 0,
  gold_per_hour  integer not null default 0,
  capacity       integer not null default 0,
  primary key (type, level)
);

-- How many of each building a town hall level allows.
create table if not exists public.game_building_limits (
  type       text not null references public.game_building_types(type) on delete cascade,
  town_hall  integer not null check (town_hall >= 1),
  max_count  integer not null check (max_count >= 0),
  primary key (type, town_hall)
);

-- The characters. Stats for battle live in js/keep-data.js; the server only
-- needs to know which characters exist and how rare each one is.
create table if not exists public.game_character_types (
  key     text primary key,
  rarity  text not null check (rarity in ('common', 'rare', 'epic', 'legendary')),
  sort    integer not null default 0
);

-- What it costs to bring a character of a rarity up to `level`.
create table if not exists public.game_character_levels (
  rarity  text not null check (rarity in ('common', 'rare', 'epic', 'legendary')),
  level   integer not null check (level >= 2),
  pieces  integer not null check (pieces >= 0),
  gold    integer not null check (gold >= 0),
  primary key (rarity, level)
);


-- --------------------------------------------------------------------
-- What each profile owns.
-- --------------------------------------------------------------------

-- A building on the 20×20 grid. level is 0 while its first build is still
-- under way. An upgrade sets upgrading_to and upgrade_ends_at; the level
-- moves on once that time has passed (game__settle does it, lazily, at the
-- start of every game function, and the client shows it the same way).
-- collected_at is when a gold mine was last emptied.
create table if not exists public.game_buildings (
  id               uuid primary key default gen_random_uuid(),
  profile_id       uuid not null references public.profiles(id) on delete cascade,
  type             text not null references public.game_building_types(type),
  level            integer not null default 0 check (level >= 0),
  x                integer not null check (x between 0 and 19),
  y                integer not null check (y between 0 and 19),
  upgrading_to     integer,
  upgrade_ends_at  timestamptz,
  collected_at     timestamptz not null default now(),
  created_at       timestamptz not null default now(),
  constraint game_buildings_upgrade_pair check ((upgrading_to is null) = (upgrade_ends_at is null))
);

create index if not exists idx_game_buildings_profile
  on public.game_buildings (profile_id);

-- A character a profile has unlocked. Duplicates from chests become pieces,
-- spent (with gold) to level up.
create table if not exists public.game_characters (
  profile_id   uuid not null references public.profiles(id) on delete cascade,
  character    text not null references public.game_character_types(key),
  level        integer not null default 1 check (level between 1 and 10),
  pieces       integer not null default 0 check (pieces >= 0),
  obtained_at  timestamptz not null default now(),
  primary key (profile_id, character)
);

-- The ledger. Every payout is one row, and the unique key is the whole
-- anti-farming rule:
--   habit         source_id = habit id,   date = the day it was ticked
--   task          source_id = task id,    date = the day the task was made
--   daily_chest   source_id = '',         date = the day all habits were done
--   streak_chest  source_id = milestone,  date = the first day of that streak
--   starter       source_id = '',         date = the day the profile started
-- Unticking and ticking again finds its row already there and pays nothing.
create table if not exists public.game_rewards (
  id          uuid primary key default gen_random_uuid(),
  profile_id  uuid not null references public.profiles(id) on delete cascade,
  source      text not null check (source in ('habit', 'task', 'daily_chest', 'streak_chest', 'starter')),
  source_id   text not null default '',
  date        date not null,
  gold        integer not null default 0,
  gems        integer not null default 0,
  contents    jsonb,
  created_at  timestamptz not null default now(),
  constraint game_rewards_once unique (profile_id, source, source_id, date)
);

create index if not exists idx_game_rewards_profile_created
  on public.game_rewards (profile_id, created_at desc);


-- --------------------------------------------------------------------
-- RLS: read for anyone signed in, write for no one (see the top).
-- --------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'game_profiles', 'game_building_types', 'game_building_levels', 'game_building_limits',
    'game_character_types', 'game_character_levels', 'game_buildings', 'game_characters', 'game_rewards'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_read', t);
    execute format('create policy %I on public.%I for select to authenticated using (true)', t || '_read', t);
  end loop;
end $$;


-- --------------------------------------------------------------------
-- The catalogue rows. Upserted, so running the file again rebalances.
-- --------------------------------------------------------------------
insert into public.game_building_types (type, name, width, height, max_level, sort) values
  ('townhall',  'Town hall',    4, 4, 5, 1),
  ('goldmine',  'Gold mine',    2, 2, 5, 2),
  ('vault',     'Vault',        2, 2, 5, 3),
  ('archer',    'Archer tower', 2, 2, 5, 4),
  ('cannon',    'Cannon',       2, 2, 5, 5),
  ('magetower', 'Mage tower',   2, 2, 3, 6),
  ('wall',      'Wall',         1, 1, 5, 7),
  ('trap',      'Spike trap',   1, 1, 3, 8)
on conflict (type) do update set
  name = excluded.name, width = excluded.width, height = excluded.height,
  max_level = excluded.max_level, sort = excluded.sort;

insert into public.game_building_levels
  (type, level, cost, build_seconds, town_hall, hitpoints, damage, range, gold_per_hour, capacity) values
  -- the town hall: its level caps every other building, and it stores gold
  ('townhall', 1,     0,     0, 1, 1500, 0, 0, 0,  1000),
  ('townhall', 2,  1000,  1800, 1, 2000, 0, 0, 0,  2000),
  ('townhall', 3,  3000,  7200, 2, 2600, 0, 0, 0,  4000),
  ('townhall', 4,  8000, 21600, 3, 3300, 0, 0, 0,  8000),
  ('townhall', 5, 18000, 43200, 4, 4200, 0, 0, 0, 15000),
  -- gold mines: a little gold every hour, up to their own capacity
  ('goldmine', 1,   150,    60, 1,  400, 0, 0,  6,  50),
  ('goldmine', 2,   400,   600, 2,  500, 0, 0, 10, 100),
  ('goldmine', 3,  1000,  2700, 3,  620, 0, 0, 16, 180),
  ('goldmine', 4,  2400, 10800, 4,  760, 0, 0, 24, 300),
  ('goldmine', 5,  5500, 28800, 5,  900, 0, 0, 35, 500),
  -- vaults: raise how much gold mines can fill up to (and, in round 2, what can be raided)
  ('vault', 1,   250,   120, 1,  600, 0, 0, 0,  1500),
  ('vault', 2,   700,   900, 2,  800, 0, 0, 0,  3000),
  ('vault', 3,  1600,  3600, 3, 1000, 0, 0, 0,  6000),
  ('vault', 4,  4000, 14400, 4, 1250, 0, 0, 0, 12000),
  ('vault', 5,  9000, 36000, 5, 1500, 0, 0, 0, 25000),
  -- archer tower: long range, hits air and ground
  ('archer', 1,   300,   120, 1,  500, 18, 6.0, 0, 0),
  ('archer', 2,   800,   900, 2,  600, 24, 6.0, 0, 0),
  ('archer', 3,  1900,  3600, 3,  720, 32, 6.5, 0, 0),
  ('archer', 4,  4500, 14400, 4,  860, 42, 6.5, 0, 0),
  ('archer', 5, 10000, 36000, 5, 1000, 55, 7.0, 0, 0),
  -- cannon: heavy, short range, ground only
  ('cannon', 1,   400,   180, 1,  600, 30, 5.0, 0, 0),
  ('cannon', 2,  1000,  1200, 2,  720, 40, 5.0, 0, 0),
  ('cannon', 3,  2300,  5400, 3,  860, 54, 5.0, 0, 0),
  ('cannon', 4,  5200, 16200, 4, 1000, 70, 5.5, 0, 0),
  ('cannon', 5, 11500, 39600, 5, 1200, 90, 5.5, 0, 0),
  -- mage tower: splash damage, from town hall 3
  ('magetower', 1,  2000,  3600, 3,  700, 28, 5.5, 0, 0),
  ('magetower', 2,  4500, 10800, 4,  850, 38, 5.5, 0, 0),
  ('magetower', 3,  9500, 28800, 5, 1000, 50, 6.0, 0, 0),
  -- walls: instant
  ('wall', 1,   25, 0, 1,  300, 0, 0, 0, 0),
  ('wall', 2,   75, 0, 2,  550, 0, 0, 0, 0),
  ('wall', 3,  200, 0, 3,  900, 0, 0, 0, 0),
  ('wall', 4,  500, 0, 4, 1400, 0, 0, 0, 0),
  ('wall', 5, 1200, 0, 5, 2100, 0, 0, 0, 0),
  -- spike traps: hidden from anyone scouting, from town hall 2
  ('trap', 1,  150,    0, 2, 1, 120, 1.0, 0, 0),
  ('trap', 2,  450,  600, 3, 1, 180, 1.0, 0, 0),
  ('trap', 3, 1100, 1800, 4, 1, 260, 1.0, 0, 0)
on conflict (type, level) do update set
  cost = excluded.cost, build_seconds = excluded.build_seconds, town_hall = excluded.town_hall,
  hitpoints = excluded.hitpoints, damage = excluded.damage, range = excluded.range,
  gold_per_hour = excluded.gold_per_hour, capacity = excluded.capacity;

insert into public.game_building_limits (type, town_hall, max_count)
select l.type, th.level, (l.counts)[th.level]
from (values
  ('townhall',  array[1, 1, 1, 1, 1]),
  ('goldmine',  array[1, 2, 3, 3, 4]),
  ('vault',     array[1, 1, 2, 2, 3]),
  ('archer',    array[1, 1, 2, 3, 3]),
  ('cannon',    array[1, 1, 2, 2, 3]),
  ('magetower', array[0, 0, 1, 1, 2]),
  ('wall',      array[10, 25, 45, 70, 100]),
  ('trap',      array[0, 2, 4, 6, 8])
) as l(type, counts)
cross join generate_series(1, 5) as th(level)
on conflict (type, town_hall) do update set max_count = excluded.max_count;

insert into public.game_character_types (key, rarity, sort) values
  ('knight', 'common', 1), ('archer', 'common', 2), ('scout', 'common', 3),
  ('rogue', 'rare', 4), ('bomber', 'rare', 5), ('healer', 'rare', 6),
  ('giant', 'epic', 7), ('wizard', 'epic', 8), ('ram', 'epic', 9),
  ('golem', 'legendary', 10)
on conflict (key) do update set rarity = excluded.rarity, sort = excluded.sort;

insert into public.game_character_levels (rarity, level, pieces, gold) values
  ('common', 2, 10, 50),   ('common', 3, 20, 150),   ('common', 4, 40, 400),    ('common', 5, 80, 1000),
  ('rare', 2, 4, 100),     ('rare', 3, 8, 300),      ('rare', 4, 16, 800),      ('rare', 5, 32, 2000),
  ('epic', 2, 2, 300),     ('epic', 3, 4, 800),      ('epic', 4, 8, 2000),      ('epic', 5, 16, 5000),
  ('legendary', 2, 1, 1000), ('legendary', 3, 2, 2500), ('legendary', 4, 4, 6000), ('legendary', 5, 8, 12000)
on conflict (rarity, level) do update set pieces = excluded.pieces, gold = excluded.gold;


-- ====================================================================
-- Internal helpers. Not callable from the app (execute is revoked below);
-- only the public functions further down use them.
-- ====================================================================

-- "Today" for this profile, in its own timezone.
create or replace function public.game__today(p_profile uuid)
returns date
language sql stable security definer set search_path = public, pg_temp
as $$
  select (now() at time zone coalesce(
    (select timezone from public.game_profiles where profile_id = p_profile),
    'Africa/Casablanca'))::date;
$$;

create or replace function public.game__wallet(p_profile uuid)
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object('gold', gold, 'gems', gems, 'trophies', trophies)
  from public.game_profiles where profile_id = p_profile;
$$;

-- Finishes every build or upgrade whose time is up. A brand-new mine starts
-- producing when its first build ends, not when it was ordered.
create or replace function public.game__settle(p_profile uuid)
returns void
language sql security definer set search_path = public, pg_temp
as $$
  update public.game_buildings
     set level = upgrading_to,
         collected_at = case when level = 0 then upgrade_ends_at else collected_at end,
         upgrading_to = null,
         upgrade_ends_at = null
   where profile_id = p_profile
     and upgrade_ends_at is not null
     and upgrade_ends_at <= now();
$$;

-- Creates the wallet, the town hall and the two starter characters the
-- first time a profile plays (or earns its first reward). Does nothing
-- after that.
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
end;
$$;

create or replace function public.game__town_hall(p_profile uuid)
returns integer
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(max(level), 1) from public.game_buildings
  where profile_id = p_profile and type = 'townhall';
$$;

-- How much gold mines may fill this profile up to: the town hall's own
-- store plus every finished vault.
create or replace function public.game__capacity(p_profile uuid)
returns integer
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(sum(l.capacity), 0)::integer
  from public.game_buildings b
  join public.game_building_levels l on l.type = b.type and l.level = b.level
  where b.profile_id = p_profile and b.type in ('townhall', 'vault') and b.level >= 1;
$$;

create or replace function public.game__busy_builders(p_profile uuid)
returns integer
language sql stable security definer set search_path = public, pg_temp
as $$
  select count(*)::integer from public.game_buildings
  where profile_id = p_profile and upgrade_ends_at is not null and upgrade_ends_at > now();
$$;

-- Does a building of this type fit at (x, y), clear of every other building
-- (optionally ignoring the one being moved)?
create or replace function public.game__fits(p_profile uuid, p_type text, p_x integer, p_y integer, p_ignore uuid default null)
returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select p_x >= 0 and p_y >= 0 and p_x + t.width <= 20 and p_y + t.height <= 20
     and not exists (
       select 1
       from public.game_buildings b
       join public.game_building_types bt on bt.type = b.type
       where b.profile_id = p_profile
         and (p_ignore is null or b.id <> p_ignore)
         and p_x < b.x + bt.width and b.x < p_x + t.width
         and p_y < b.y + bt.height and b.y < p_y + t.height
     )
  from public.game_building_types t
  where t.type = p_type;
$$;

-- Adds `p_count` cards of a character. A character the profile doesn't have
-- yet is unlocked by the first card; the rest, and every card of one it
-- already has, become pieces.
create or replace function public.game__add_cards(p_profile uuid, p_character text, p_count integer)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_new boolean;
begin
  insert into public.game_characters (profile_id, character, level, pieces)
  values (p_profile, p_character, 1, greatest(p_count - 1, 0))
  on conflict (profile_id, character)
  do update set pieces = public.game_characters.pieces + p_count
  returning (xmax = 0) into v_new;
  return jsonb_build_object('character', p_character, 'count', p_count, 'new', v_new);
end;
$$;

-- A random character of a rarity; with p_unowned, only ones the profile
-- doesn't have yet. Null if there is none.
create or replace function public.game__pick_character(p_profile uuid, p_rarity text, p_unowned boolean)
returns text
language sql volatile security definer set search_path = public, pg_temp
as $$
  select t.key from public.game_character_types t
  where (p_rarity is null or t.rarity = p_rarity)
    and (not p_unowned or not exists (
      select 1 from public.game_characters c where c.profile_id = p_profile and c.character = t.key))
  order by random()
  limit 1;
$$;

-- Opens a chest straight into the profile's wallet and collection, and
-- writes it in the ledger. Returns null — and gives nothing — if that
-- ledger key has already paid out.
--   daily:   80–150 gold, sometimes gems, one stack of cards (rarity rolled)
--   streak:  gold and gems that grow with the milestone, and always a
--            character the profile doesn't have yet (pieces if it has them all)
create or replace function public.game__grant_chest(
  p_profile uuid, p_source text, p_source_id text, p_date date, p_milestone integer
)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_id uuid;
  v_gold integer;
  v_gems integer;
  v_roll double precision;
  v_rarity text;
  v_character text;
  v_count integer;
  v_cards jsonb := '[]'::jsonb;
  v_contents jsonb;
begin
  insert into public.game_rewards (profile_id, source, source_id, date)
  values (p_profile, p_source, coalesce(p_source_id, ''), p_date)
  on conflict on constraint game_rewards_once do nothing
  returning id into v_id;
  if v_id is null then
    return null;
  end if;

  if p_source = 'daily_chest' then
    v_gold := 80 + floor(random() * 71)::integer;
    v_gems := case when random() < 0.25 then 1 + floor(random() * 2)::integer else 0 end;
    v_roll := random();
    v_rarity := case
      when v_roll < 0.02 then 'legendary'
      when v_roll < 0.12 then 'epic'
      when v_roll < 0.40 then 'rare'
      else 'common' end;
    v_character := public.game__pick_character(p_profile, v_rarity, false);
    v_count := case v_rarity
      when 'common' then 6 + floor(random() * 5)::integer
      when 'rare' then 2 + floor(random() * 3)::integer
      when 'epic' then 1 + floor(random() * 2)::integer
      else 1 end;
    v_cards := v_cards || public.game__add_cards(p_profile, v_character, v_count);
  else
    v_gold := 100 + p_milestone * 25;
    v_gems := case
      when p_milestone >= 100 then 40 when p_milestone >= 60 then 25
      when p_milestone >= 30 then 15 when p_milestone >= 14 then 8
      when p_milestone >= 7 then 5 else 2 end;
    v_rarity := case
      when p_milestone >= 100 then 'legendary' when p_milestone >= 30 then 'epic'
      when p_milestone >= 7 then 'rare' else 'common' end;
    -- A new face if there is one: first at the milestone's rarity, then any.
    v_character := coalesce(
      public.game__pick_character(p_profile, v_rarity, true),
      public.game__pick_character(p_profile, null, true));
    if v_character is not null then
      v_cards := v_cards || public.game__add_cards(p_profile, v_character, 1);
    else
      v_character := public.game__pick_character(p_profile, v_rarity, false);
      v_count := case v_rarity when 'common' then 20 when 'rare' then 8 when 'epic' then 4 else 2 end;
      v_cards := v_cards || public.game__add_cards(p_profile, v_character, v_count);
    end if;
  end if;

  update public.game_profiles
     set gold = gold + v_gold, gems = gems + v_gems, updated_at = now()
   where profile_id = p_profile;

  v_contents := jsonb_build_object(
    'kind', 'chest',
    'chest', case when p_source = 'daily_chest' then 'daily' else 'streak' end,
    'milestone', p_milestone,
    'gold', v_gold,
    'gems', v_gems,
    'cards', v_cards);

  update public.game_rewards
     set gold = v_gold, gems = v_gems, contents = v_contents
   where id = v_id;

  return v_contents;
end;
$$;

-- The overall streak, the one the Habits page leads with: consecutive days,
-- ending on p_day, with at least one habit ticked.
create or replace function public.game__streak(p_profile uuid, p_day date)
returns integer
language sql stable security definer set search_path = public, pg_temp
as $$
  with days as (
    select distinct e.date
    from public.habit_entries e
    join public.habits h on h.id = e.habit_id
    where h.profile_id = p_profile and e.completed
      and e.date <= p_day and e.date > p_day - 400
  ),
  ranked as (
    select date, (p_day - date) as gap, row_number() over (order by date desc) - 1 as rn from days
  )
  select count(*)::integer from ranked where gap = rn;
$$;


-- ====================================================================
-- Public functions — the only way any game value changes.
-- Every one takes the profile it acts for: there is one shared login, so
-- the profile is a parameter, and the rules (not the caller) decide what
-- it is owed.
-- ====================================================================

-- Called when the game opens. Creates the profile's keep the first time
-- (with its timezone), finishes any upgrade whose time is up, and returns
-- the wallet.
create or replace function public.game_open(p_profile uuid, p_timezone text default null)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform public.game__ensure(p_profile, p_timezone);
  perform public.game__settle(p_profile);
  return public.game__wallet(p_profile);
end;
$$;

-- A habit was ticked. Pays, at most once per habit per day, and only for a
-- tick that really is in habit_entries for the profile's today:
--   50 gold for the habit;
--   the daily chest, the first time every active habit is done today;
--   a streak chest for each milestone (3, 7, 14, 30, 60, 100 days) the
--   current streak has reached and that this run of the streak hasn't paid.
-- Returns { rewards: [...], wallet }. An empty list is not an error.
create or replace function public.game_claim_habit(p_profile uuid, p_habit uuid, p_date date, p_timezone text default null)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_today date;
  v_rewards jsonb := '[]'::jsonb;
  v_paid integer;
  v_chest jsonb;
  v_streak integer;
  v_start date;
  v_milestone integer;
begin
  perform public.game__ensure(p_profile, p_timezone);
  v_today := public.game__today(p_profile);

  if p_date is distinct from v_today then
    return jsonb_build_object('rewards', v_rewards, 'wallet', public.game__wallet(p_profile), 'reason', 'not_today');
  end if;

  if not exists (
    select 1 from public.habit_entries e
    join public.habits h on h.id = e.habit_id
    where e.habit_id = p_habit and h.profile_id = p_profile
      and e.date = v_today and e.completed
  ) then
    return jsonb_build_object('rewards', v_rewards, 'wallet', public.game__wallet(p_profile), 'reason', 'not_ticked');
  end if;

  insert into public.game_rewards (profile_id, source, source_id, date, gold)
  values (p_profile, 'habit', p_habit::text, v_today, 50)
  on conflict on constraint game_rewards_once do nothing;
  get diagnostics v_paid = row_count;
  if v_paid = 1 then
    update public.game_profiles set gold = gold + 50, updated_at = now() where profile_id = p_profile;
    v_rewards := v_rewards || jsonb_build_object('kind', 'gold', 'amount', 50, 'source', 'habit');
  end if;

  -- Every active habit done today?
  if exists (select 1 from public.habits where profile_id = p_profile and active)
     and not exists (
       select 1 from public.habits h
       where h.profile_id = p_profile and h.active
         and not exists (
           select 1 from public.habit_entries e
           where e.habit_id = h.id and e.date = v_today and e.completed))
  then
    v_chest := public.game__grant_chest(p_profile, 'daily_chest', '', v_today, 0);
    if v_chest is not null then
      v_rewards := v_rewards || v_chest;
    end if;
  end if;

  -- Streak milestones, keyed by the day this run of the streak began, so a
  -- milestone pays once per run however often today is unticked and ticked.
  v_streak := public.game__streak(p_profile, v_today);
  v_start := v_today - (v_streak - 1);
  foreach v_milestone in array array[3, 7, 14, 30, 60, 100] loop
    exit when v_milestone > v_streak;
    v_chest := public.game__grant_chest(p_profile, 'streak_chest', v_milestone::text, v_start, v_milestone);
    if v_chest is not null then
      v_rewards := v_rewards || v_chest;
    end if;
  end loop;

  return jsonb_build_object('rewards', v_rewards, 'wallet', public.game__wallet(p_profile), 'streak', v_streak);
end;
$$;

-- A task was completed. 15 gold, once per task, only if it was marked done
-- within the last hour (so years of old done tasks can't be cashed in), and
-- at most 10 tasks a day (so a pile of throwaway tasks can't either).
create or replace function public.game_claim_task(p_profile uuid, p_task uuid, p_timezone text default null)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_today date;
  v_tz text;
  v_created date;
  v_count integer;
  v_paid integer;
  v_rewards jsonb := '[]'::jsonb;
begin
  perform public.game__ensure(p_profile, p_timezone);
  v_today := public.game__today(p_profile);
  select timezone into v_tz from public.game_profiles where profile_id = p_profile;

  select (t.created_at at time zone v_tz)::date into v_created
  from public.tasks t
  where t.id = p_task and t.profile_id = p_profile and t.done
    and t.completed_at is not null and t.completed_at > now() - interval '1 hour';
  if v_created is null then
    return jsonb_build_object('rewards', v_rewards, 'wallet', public.game__wallet(p_profile), 'reason', 'not_done');
  end if;

  select count(*) into v_count from public.game_rewards
  where profile_id = p_profile and source = 'task'
    and (created_at at time zone v_tz)::date = v_today;
  if v_count >= 10 then
    return jsonb_build_object('rewards', v_rewards, 'wallet', public.game__wallet(p_profile), 'reason', 'daily_cap');
  end if;

  insert into public.game_rewards (profile_id, source, source_id, date, gold)
  values (p_profile, 'task', p_task::text, v_created, 15)
  on conflict on constraint game_rewards_once do nothing;
  get diagnostics v_paid = row_count;
  if v_paid = 1 then
    update public.game_profiles set gold = gold + 15, updated_at = now() where profile_id = p_profile;
    v_rewards := v_rewards || jsonb_build_object('kind', 'gold', 'amount', 15, 'source', 'task');
  end if;

  return jsonb_build_object('rewards', v_rewards, 'wallet', public.game__wallet(p_profile));
end;
$$;

-- Builds something new at (x, y). Pays the level-1 cost now; the building
-- appears as a construction site until its build time is up (walls and
-- level-1 traps are instant).
create or replace function public.game_build(p_profile uuid, p_type text, p_x integer, p_y integer)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_gold integer;
  v_th integer;
  v_lvl public.game_building_levels%rowtype;
  v_count integer;
  v_max integer;
  v_name text;
  v_row public.game_buildings%rowtype;
begin
  perform public.game__ensure(p_profile, null);
  perform public.game__settle(p_profile);
  select gold into v_gold from public.game_profiles where profile_id = p_profile for update;

  select name into v_name from public.game_building_types where type = p_type;
  if v_name is null then
    raise exception 'There is no building called "%".', p_type;
  end if;
  if p_type = 'townhall' then
    raise exception 'A keep has one town hall. Upgrade it instead.';
  end if;

  v_th := public.game__town_hall(p_profile);
  select * into v_lvl from public.game_building_levels where type = p_type and level = 1;
  if v_lvl.town_hall > v_th then
    raise exception 'The % needs a level % town hall.', lower(v_name), v_lvl.town_hall;
  end if;

  select count(*) into v_count from public.game_buildings where profile_id = p_profile and type = p_type;
  select max_count into v_max from public.game_building_limits where type = p_type and town_hall = v_th;
  if v_count >= coalesce(v_max, 0) then
    raise exception 'You have every % a level % town hall allows. Upgrade the town hall for more.', lower(v_name), v_th;
  end if;

  if not coalesce(public.game__fits(p_profile, p_type, p_x, p_y, null), false) then
    raise exception 'That spot is taken. Drag it somewhere clear.';
  end if;

  if v_lvl.build_seconds > 0 and public.game__busy_builders(p_profile) >= 2 then
    raise exception 'Both builders are busy. Wait for one to finish, or finish one now with gems.';
  end if;

  if v_gold < v_lvl.cost then
    raise exception 'Not enough gold: the % costs %, you have %.', lower(v_name), v_lvl.cost, v_gold;
  end if;

  update public.game_profiles set gold = gold - v_lvl.cost, updated_at = now() where profile_id = p_profile;

  if v_lvl.build_seconds = 0 then
    insert into public.game_buildings (profile_id, type, level, x, y)
    values (p_profile, p_type, 1, p_x, p_y)
    returning * into v_row;
  else
    insert into public.game_buildings (profile_id, type, level, x, y, upgrading_to, upgrade_ends_at)
    values (p_profile, p_type, 0, p_x, p_y, 1, now() + make_interval(secs => v_lvl.build_seconds))
    returning * into v_row;
  end if;

  return jsonb_build_object('building', to_jsonb(v_row), 'wallet', public.game__wallet(p_profile));
end;
$$;

-- Starts the next level of a building.
create or replace function public.game_upgrade(p_profile uuid, p_building uuid)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_gold integer;
  v_b public.game_buildings%rowtype;
  v_next public.game_building_levels%rowtype;
  v_name text;
  v_th integer;
begin
  perform public.game__settle(p_profile);
  select gold into v_gold from public.game_profiles where profile_id = p_profile for update;

  select * into v_b from public.game_buildings where id = p_building and profile_id = p_profile for update;
  if v_b.id is null then
    raise exception 'That building isn''t in this keep any more. Reload and try again.';
  end if;
  if v_b.upgrade_ends_at is not null then
    raise exception 'It''s already being built. Wait for it, or finish it now with gems.';
  end if;

  select name into v_name from public.game_building_types where type = v_b.type;
  select * into v_next from public.game_building_levels where type = v_b.type and level = v_b.level + 1;
  if v_next.type is null then
    raise exception 'The % is already at its highest level.', lower(v_name);
  end if;

  v_th := public.game__town_hall(p_profile);
  if v_b.type <> 'townhall' and v_next.level > v_th then
    raise exception 'Upgrade the town hall first: nothing can be a higher level than the town hall.';
  end if;
  if v_next.town_hall > v_th then
    raise exception 'Level % % needs a level % town hall.', v_next.level, lower(v_name), v_next.town_hall;
  end if;

  if v_next.build_seconds > 0 and public.game__busy_builders(p_profile) >= 2 then
    raise exception 'Both builders are busy. Wait for one to finish, or finish one now with gems.';
  end if;

  if v_gold < v_next.cost then
    raise exception 'Not enough gold: level % costs %, you have %.', v_next.level, v_next.cost, v_gold;
  end if;

  update public.game_profiles set gold = gold - v_next.cost, updated_at = now() where profile_id = p_profile;

  if v_next.build_seconds = 0 then
    update public.game_buildings set level = v_next.level where id = v_b.id returning * into v_b;
  else
    update public.game_buildings
       set upgrading_to = v_next.level,
           upgrade_ends_at = now() + make_interval(secs => v_next.build_seconds)
     where id = v_b.id
    returning * into v_b;
  end if;

  return jsonb_build_object('building', to_jsonb(v_b), 'wallet', public.game__wallet(p_profile));
end;
$$;

-- Moves a building to a clear spot. Free, even mid-upgrade.
create or replace function public.game_move(p_profile uuid, p_building uuid, p_x integer, p_y integer)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_b public.game_buildings%rowtype;
begin
  select * into v_b from public.game_buildings where id = p_building and profile_id = p_profile for update;
  if v_b.id is null then
    raise exception 'That building isn''t in this keep any more. Reload and try again.';
  end if;
  if not coalesce(public.game__fits(p_profile, v_b.type, p_x, p_y, v_b.id), false) then
    raise exception 'That spot is taken. Drag it somewhere clear.';
  end if;
  update public.game_buildings set x = p_x, y = p_y where id = v_b.id returning * into v_b;
  return jsonb_build_object('building', to_jsonb(v_b));
end;
$$;

-- Empties a gold mine into the wallet, as far as the storage allows. Gold a
-- full keep can't take stays in the mine.
create or replace function public.game_collect(p_profile uuid, p_building uuid)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_b public.game_buildings%rowtype;
  v_lvl public.game_building_levels%rowtype;
  v_gold integer;
  v_made integer;
  v_room integer;
  v_take integer;
begin
  perform public.game__settle(p_profile);
  select gold into v_gold from public.game_profiles where profile_id = p_profile for update;
  select * into v_b from public.game_buildings
   where id = p_building and profile_id = p_profile and type = 'goldmine' for update;
  if v_b.id is null or v_b.level < 1 then
    raise exception 'There''s no finished gold mine there to collect from.';
  end if;

  select * into v_lvl from public.game_building_levels where type = 'goldmine' and level = v_b.level;
  v_made := least(v_lvl.capacity,
    floor(v_lvl.gold_per_hour * extract(epoch from (now() - v_b.collected_at)) / 3600.0)::integer);
  v_room := greatest(public.game__capacity(p_profile) - v_gold, 0);
  v_take := least(v_made, v_room);

  if v_made > 0 and v_take = 0 then
    raise exception 'Your storage is full. Build or upgrade a vault to keep more gold.';
  end if;

  if v_take > 0 then
    update public.game_profiles set gold = gold + v_take, updated_at = now() where profile_id = p_profile;
    -- What didn't fit stays in the mine: the clock is wound back by that much.
    update public.game_buildings
       set collected_at = now() - make_interval(secs => ((v_made - v_take) * 3600.0 / v_lvl.gold_per_hour))
     where id = v_b.id;
  end if;

  return jsonb_build_object('collected', v_take, 'wallet', public.game__wallet(p_profile));
end;
$$;

-- Finishes a build or upgrade right away for gems: one gem per started ten
-- minutes still to go.
create or replace function public.game_finish_now(p_profile uuid, p_building uuid)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_b public.game_buildings%rowtype;
  v_gems integer;
  v_cost integer;
begin
  perform public.game__settle(p_profile);
  select gems into v_gems from public.game_profiles where profile_id = p_profile for update;
  select * into v_b from public.game_buildings where id = p_building and profile_id = p_profile for update;
  if v_b.id is null or v_b.upgrade_ends_at is null then
    raise exception 'That building isn''t being built any more.';
  end if;
  v_cost := greatest(1, ceil(extract(epoch from (v_b.upgrade_ends_at - now())) / 600.0)::integer);
  if v_gems < v_cost then
    raise exception 'Not enough gems: finishing now costs %, you have %.', v_cost, v_gems;
  end if;
  update public.game_profiles set gems = gems - v_cost, updated_at = now() where profile_id = p_profile;
  update public.game_buildings set upgrade_ends_at = now() where id = v_b.id;
  perform public.game__settle(p_profile);
  select * into v_b from public.game_buildings where id = p_building;
  return jsonb_build_object('building', to_jsonb(v_b), 'gems_spent', v_cost, 'wallet', public.game__wallet(p_profile));
end;
$$;

-- Levels a character up with pieces and gold.
create or replace function public.game_upgrade_character(p_profile uuid, p_character text)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_c public.game_characters%rowtype;
  v_rarity text;
  v_cost public.game_character_levels%rowtype;
  v_gold integer;
begin
  select gold into v_gold from public.game_profiles where profile_id = p_profile for update;
  select * into v_c from public.game_characters
   where profile_id = p_profile and character = p_character for update;
  if v_c.profile_id is null then
    raise exception 'You haven''t unlocked that character yet. They come from chests.';
  end if;
  select rarity into v_rarity from public.game_character_types where key = p_character;
  select * into v_cost from public.game_character_levels where rarity = v_rarity and level = v_c.level + 1;
  if v_cost.rarity is null then
    raise exception 'Already at the highest level.';
  end if;
  if v_c.pieces < v_cost.pieces then
    raise exception 'Not enough cards: level % needs %, you have %.', v_cost.level, v_cost.pieces, v_c.pieces;
  end if;
  if v_gold < v_cost.gold then
    raise exception 'Not enough gold: level % costs %, you have %.', v_cost.level, v_cost.gold, v_gold;
  end if;

  update public.game_profiles set gold = gold - v_cost.gold, updated_at = now() where profile_id = p_profile;
  update public.game_characters
     set level = level + 1, pieces = pieces - v_cost.pieces
   where profile_id = p_profile and character = p_character
  returning * into v_c;

  return jsonb_build_object('character', to_jsonb(v_c), 'wallet', public.game__wallet(p_profile));
end;
$$;


-- --------------------------------------------------------------------
-- Who may call what. Supabase grants execute on new functions to every
-- role by default; take that back, then give the app (signed in) the
-- public functions only. The helpers stay callable by their owner alone.
-- --------------------------------------------------------------------
revoke execute on function
  public.game__today(uuid), public.game__wallet(uuid), public.game__settle(uuid),
  public.game__ensure(uuid, text), public.game__town_hall(uuid), public.game__capacity(uuid),
  public.game__busy_builders(uuid), public.game__fits(uuid, text, integer, integer, uuid),
  public.game__add_cards(uuid, text, integer), public.game__pick_character(uuid, text, boolean),
  public.game__grant_chest(uuid, text, text, date, integer), public.game__streak(uuid, date),
  public.game_open(uuid, text), public.game_claim_habit(uuid, uuid, date, text),
  public.game_claim_task(uuid, uuid, text), public.game_build(uuid, text, integer, integer),
  public.game_upgrade(uuid, uuid), public.game_move(uuid, uuid, integer, integer),
  public.game_collect(uuid, uuid), public.game_finish_now(uuid, uuid),
  public.game_upgrade_character(uuid, text)
from public, anon, authenticated;

grant execute on function
  public.game_open(uuid, text), public.game_claim_habit(uuid, uuid, date, text),
  public.game_claim_task(uuid, uuid, text), public.game_build(uuid, text, integer, integer),
  public.game_upgrade(uuid, uuid), public.game_move(uuid, uuid, integer, integer),
  public.game_collect(uuid, uuid), public.game_finish_now(uuid, uuid),
  public.game_upgrade_character(uuid, text)
to authenticated;
