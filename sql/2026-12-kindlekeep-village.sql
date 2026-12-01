-- Kindlekeep: the living village, round 7.
--
-- Run this in the Supabase SQL editor AFTER every other Kindlekeep file,
-- sql/2026-12-kindlekeep-defenders.sql included: it replaces game__fits, so
-- it has to come last. Re-running it is safe (everything is create or
-- replace / if not exists / upsert).
--
-- Step 0, building in bulk:
--   game__land_ok      is a footprint on open land inside the plot? (the one
--                      place the plot's size lives)
--   game__fits         replaced: game__land_ok + clear of every building
--   game_build_many    several copies of one instant building (walls, traps)
--                      in one go: every spot checked, all or nothing
--   game_move_many     several buildings moved together; checked as the
--                      final layout, so a row of walls can slide along itself
--   game_upgrade_many  several instant upgrades (walls) in one go
--
-- Step 1, more land:
--   game_land_rules    BALANCE.land, mirrored (the server charges from it)
--   game_obstacles     what covers each keep's land, 2 x 2 patches in rings
--   plot_size          every keep on the old 20 x 20 moves into the middle
--                      of the 32 x 32 plot, once
--   game_clear_obstacle  clears one for gold, if the town hall allows its ring
--   game__ensure, game__starter_defenses  replaced: the town hall in the
--                      middle of the bigger plot, the land laid out
--   game_battle_rules  version 3, plot 32 (the raid's field grows with it)
--
-- Step 2, paths:
--   'path'             a stone path, 1 x 1, at once, 5 gold; villagers walk on it
--   in_raids           on game_building_types; false for paths, and a trigger
--                      (game__raid_layout) leaves them out of a raid's snapshot
--
-- Step 3a, the village's buildings:
--   house, bakery, blacksmith, builder's hut  in the catalogue
--   game_keep_rules    BALANCE.keep, mirrored: builders and their gem price,
--                      the blacksmith's discount
--   builders           on game_profiles (2); game_hire_builder hires the 3rd
--                      and 4th for gems at a builder's hut
--   game_build, game_upgrade, game_upgrade_many  replaced: the keep's own
--                      builders, and the blacksmith's discount on upgrades
--
-- Step 3b: farm field (not in raids), market, tavern, hero hall
--
-- Step 7, the habits shape the village:
--   game_keep_rules    version 2: villagers, happiness
--   villagers, village_day  on game_profiles: settled a day at a time by
--                      game_village (replaced: it now also returns the
--                      headcount and the happiness)
--   game_collect       replaced: a happy keep's mines pay a bonus
--   decorations        flower bed, lantern, bench, young tree, banner,
--                      fountain (not in raids; they raise happiness)
--
-- Step 8, habit buildings:
--   library, training ground, mosque, scribe's desk: free, once a linked
--   habit's own streak reaches 7 days (game_keep_rules version 3)
--   game_habit_links   which habit each listens to
--   game_habit_buildings, game_link_habit, game_build_habit
--
-- Step 9, visitors:
--   a travelling merchant (game_keep_rules version 4): game_merchant,
--   game_buy_from_merchant; the reward ledger's sources gain 'merchant'
--
-- Like every game function: security definer, granted to authenticated
-- only, the client never sends an amount.

-- --------------------------------------------------------------------
-- The plot.
-- --------------------------------------------------------------------
-- game__land_ok and game__fits are in the land section below (a sql
-- function needs what it calls to exist first).

-- --------------------------------------------------------------------
-- Several copies of one building, for walls and traps (instant builds
-- only: a timed build needs a builder each). All of them or none.
-- --------------------------------------------------------------------
create or replace function public.game_build_many(p_profile uuid, p_type text, p_spots jsonb)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_gold integer;
  v_th integer;
  v_lvl public.game_building_levels%rowtype;
  v_name text;
  v_count integer;
  v_max integer;
  v_n integer;
  v_spot jsonb;
  v_x integer;
  v_y integer;
  v_row public.game_buildings%rowtype;
  v_rows jsonb := '[]'::jsonb;
  v_plural text;
  v_w integer;
  v_h integer;
begin
  perform public.game__ensure(p_profile, null);
  perform public.game__settle(p_profile);
  select gold into v_gold from public.game_profiles where profile_id = p_profile for update;

  select name, width, height into v_name, v_w, v_h from public.game_building_types where type = p_type;
  if v_name is null then
    raise exception 'There is no building called "%".', p_type;
  end if;
  if p_type = 'townhall' then
    raise exception 'A keep has one town hall. Upgrade it instead.';
  end if;
  v_plural := lower(v_name) || 's';
  if jsonb_typeof(p_spots) is distinct from 'array' or jsonb_array_length(p_spots) < 1 then
    raise exception 'Nothing to build: pick at least one spot.';
  end if;
  v_n := jsonb_array_length(p_spots);
  if v_n > 200 then
    raise exception 'That''s too many at once. Build them in smaller groups.';
  end if;

  v_th := public.game__town_hall(p_profile);
  select * into v_lvl from public.game_building_levels where type = p_type and level = 1;
  if v_lvl.town_hall > v_th then
    raise exception 'The % needs a level % town hall.', lower(v_name), v_lvl.town_hall;
  end if;
  if v_lvl.build_seconds > 0 then
    raise exception 'Only buildings that go up at once (walls, traps, decorations) can be placed several at a time.';
  end if;

  select count(*) into v_count from public.game_buildings where profile_id = p_profile and type = p_type;
  select max_count into v_max from public.game_building_limits where type = p_type and town_hall = v_th;
  if v_count + v_n > coalesce(v_max, 0) then
    raise exception 'A level % town hall allows % more of those (% in all). Take some away and try again.',
      v_th, greatest(coalesce(v_max, 0) - v_count, 0), coalesce(v_max, 0);
  end if;

  if v_gold < v_lvl.cost * v_n then
    raise exception 'Not enough gold: % % cost %, you have %.', v_n, v_plural, v_lvl.cost * v_n, v_gold;
  end if;

  -- One by one, so each spot is checked against the ones placed before it.
  for v_spot in select value from jsonb_array_elements(p_spots) loop
    begin
      v_x := (v_spot->>'x')::integer;
      v_y := (v_spot->>'y')::integer;
    exception when others then
      raise exception 'A spot wasn''t a pair of whole numbers.';
    end;
    if v_x is null or v_y is null then
      raise exception 'A spot wasn''t a pair of whole numbers.';
    end if;
    if not public.game__land_ok(p_profile, v_x, v_y, v_w, v_h) then
      raise exception 'One of them is off the open land (at %, %), so nothing was built. Move it back on and try again.', v_x, v_y;
    end if;
    if not coalesce(public.game__fits(p_profile, p_type, v_x, v_y, null), false) then
      raise exception 'The spot at %, % is taken, so nothing was built. Move that one and try again.', v_x, v_y;
    end if;
    insert into public.game_buildings (profile_id, type, level, x, y)
    values (p_profile, p_type, 1, v_x, v_y)
    returning * into v_row;
    v_rows := v_rows || to_jsonb(v_row);
  end loop;

  update public.game_profiles set gold = gold - v_lvl.cost * v_n, updated_at = now() where profile_id = p_profile;
  return jsonb_build_object('buildings', v_rows, 'wallet', public.game__wallet(p_profile));
end;
$$;

-- --------------------------------------------------------------------
-- Several buildings moved together. The check is on the layout they end up
-- in, so a selection can move onto tiles its own members are leaving.
-- --------------------------------------------------------------------
create or replace function public.game_move_many(p_profile uuid, p_moves jsonb)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_n integer;
  v_distinct integer;
  v_found integer;
  v_rows jsonb;
begin
  if jsonb_typeof(p_moves) is distinct from 'array' or jsonb_array_length(p_moves) < 1 then
    raise exception 'Nothing to move.';
  end if;
  v_n := jsonb_array_length(p_moves);
  if v_n > 400 then
    raise exception 'That''s too many at once. Move them in smaller groups.';
  end if;
  begin
    select count(distinct m.id), count(*) filter (where m.x is not null and m.y is not null)
      into v_distinct, v_found
    from jsonb_to_recordset(p_moves) as m(id uuid, x integer, y integer);
  exception when others then
    raise exception 'A move wasn''t an id and a pair of whole numbers.';
  end;
  if v_found <> v_n then
    raise exception 'A move wasn''t an id and a pair of whole numbers.';
  end if;
  if v_distinct <> v_n then
    raise exception 'The same building was in the list twice.';
  end if;

  -- Lock this keep's buildings, and check every one in the list is in it.
  perform 1 from public.game_buildings where profile_id = p_profile for update;
  select count(*) into v_found
  from jsonb_to_recordset(p_moves) as m(id uuid, x integer, y integer)
  join public.game_buildings b on b.id = m.id and b.profile_id = p_profile;
  if v_found <> v_n then
    raise exception 'One of those buildings isn''t in this keep any more. Reload and try again.';
  end if;

  if exists (
    select 1 from jsonb_to_recordset(p_moves) as m(id uuid, x integer, y integer)
    join public.game_buildings b on b.id = m.id
    join public.game_building_types t on t.type = b.type
    where not public.game__land_ok(p_profile, m.x, m.y, t.width, t.height)
  ) then
    raise exception 'Part of that is off the open land. Move it back on and try again.';
  end if;

  if exists (
    with m as (select * from jsonb_to_recordset(p_moves) as m(id uuid, x integer, y integer)),
    final as (
      select b.id, coalesce(m.x, b.x) as x, coalesce(m.y, b.y) as y, t.width as w, t.height as h, m.id is not null as moving
      from public.game_buildings b
      join public.game_building_types t on t.type = b.type
      left join m on m.id = b.id
      where b.profile_id = p_profile
    )
    select 1 from final a join final b on a.id < b.id
    where (a.moving or b.moving)
      and a.x < b.x + b.w and b.x < a.x + a.w
      and a.y < b.y + b.h and b.y < a.y + a.h
  ) then
    raise exception 'They don''t all fit there: something''s in the way.';
  end if;

  update public.game_buildings b set x = m.x, y = m.y
  from jsonb_to_recordset(p_moves) as m(id uuid, x integer, y integer)
  where b.id = m.id;
  select coalesce(jsonb_agg(to_jsonb(b)), '[]'::jsonb) into v_rows
  from public.game_buildings b
  where b.id in (select m.id from jsonb_to_recordset(p_moves) as m(id uuid, x integer, y integer));
  return jsonb_build_object('buildings', v_rows);
end;
$$;

-- --------------------------------------------------------------------
-- Several instant upgrades (walls) in one go, each to its next level.
-- --------------------------------------------------------------------
create or replace function public.game_upgrade_many(p_profile uuid, p_buildings jsonb)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_gold integer;
  v_th integer;
  v_total integer := 0;
  v_b public.game_buildings%rowtype;
  v_next public.game_building_levels%rowtype;
  v_name text;
  v_rows jsonb := '[]'::jsonb;
  v_id uuid;
begin
  if jsonb_typeof(p_buildings) is distinct from 'array' or jsonb_array_length(p_buildings) < 1 then
    raise exception 'Nothing to upgrade.';
  end if;
  if jsonb_array_length(p_buildings) > 400 then
    raise exception 'That''s too many at once. Upgrade them in smaller groups.';
  end if;
  perform public.game__settle(p_profile);
  select gold into v_gold from public.game_profiles where profile_id = p_profile for update;
  v_th := public.game__town_hall(p_profile);

  -- Check everything and add up the cost first: all of them, or none.
  for v_id in select distinct (value #>> '{}')::uuid from jsonb_array_elements(p_buildings) loop
    select * into v_b from public.game_buildings where id = v_id and profile_id = p_profile for update;
    if v_b.id is null then
      raise exception 'One of those isn''t in this keep any more. Reload and try again.';
    end if;
    select name into v_name from public.game_building_types where type = v_b.type;
    if v_b.upgrade_ends_at is not null then
      raise exception 'A % is being built right now. Leave it out and try again.', lower(v_name);
    end if;
    select * into v_next from public.game_building_levels where type = v_b.type and level = v_b.level + 1;
    if v_next.type is null then
      raise exception 'A % is already at its highest level. Leave it out and try again.', lower(v_name);
    end if;
    if v_next.build_seconds > 0 then
      raise exception 'Only upgrades that happen at once (walls) can be done together. Upgrade the % on its own.', lower(v_name);
    end if;
    if v_b.type <> 'townhall' and v_next.level > v_th then
      raise exception 'Upgrade the town hall first: nothing can be a higher level than the town hall.';
    end if;
    if v_next.town_hall > v_th then
      raise exception 'Level % % needs a level % town hall.', v_next.level, lower(v_name), v_next.town_hall;
    end if;
    v_total := v_total + floor(v_next.cost * (100 - public.game__smith_discount(p_profile)) / 100.0)::integer;
  end loop;

  if v_gold < v_total then
    raise exception 'Not enough gold: those upgrades cost %, you have %.', v_total, v_gold;
  end if;

  update public.game_profiles set gold = gold - v_total, updated_at = now() where profile_id = p_profile;
  for v_id in select distinct (value #>> '{}')::uuid from jsonb_array_elements(p_buildings) loop
    update public.game_buildings set level = level + 1 where id = v_id returning * into v_b;
    v_rows := v_rows || to_jsonb(v_b);
  end loop;
  return jsonb_build_object('buildings', v_rows, 'wallet', public.game__wallet(p_profile));
end;
$$;

-- ====================================================================
-- Step 1, the land: a 32 x 32 plot. The middle 20 x 20 is open; the rest
-- is covered by 2 x 2 obstacles in three rings, cleared for gold once the
-- town hall reaches the ring's level. Every number is BALANCE.land in
-- js/keep-balance.js, MIRRORED in game_land_rules below: change both.
-- ====================================================================

create table if not exists public.game_land_rules (
  id          integer primary key check (id = 1),
  rules       jsonb not null,
  updated_at  timestamptz not null default now()
);

insert into public.game_land_rules (id, rules) values (1, '{
  "version": 1,
  "grid": 32,
  "open": 20,
  "obstacle": 2,
  "road": { "x": 14, "w": 4 },
  "rings": [{ "town_hall": 1 }, { "town_hall": 2 }, { "town_hall": 4 }],
  "kinds": {
    "bush":    { "name": "Bramble thicket",    "cost": [40, 90, 180],   "weight": 3 },
    "grove":   { "name": "Oak grove",          "cost": [80, 160, 320],  "weight": 3 },
    "pines":   { "name": "Stand of pines",     "cost": [90, 180, 360],  "weight": 2 },
    "rocks":   { "name": "Mossy rocks",        "cost": [120, 240, 480], "weight": 2 },
    "boulder": { "name": "Great boulder",      "cost": [200, 400, 800], "weight": 1 },
    "stump":   { "name": "Old stump and logs", "cost": [50, 110, 220],  "weight": 1 }
  }
}'::jsonb)
on conflict (id) do update set rules = excluded.rules, updated_at = now();

-- What covers each keep's land. A row per 2 x 2 patch; cleared_at set
-- when it's cleared (kept, so a patch is never generated twice).
create table if not exists public.game_obstacles (
  profile_id  uuid not null references public.profiles(id) on delete cascade,
  id          smallint not null,
  kind        text not null,
  x           integer not null,
  y           integer not null,
  ring        integer not null check (ring between 1 and 9),
  cleared_at  timestamptz,
  primary key (profile_id, id)
);

alter table public.game_land_rules enable row level security;
alter table public.game_obstacles enable row level security;
drop policy if exists game_land_rules_read on public.game_land_rules;
create policy game_land_rules_read on public.game_land_rules for select to authenticated using (true);
drop policy if exists game_obstacles_read on public.game_obstacles;
create policy game_obstacles_read on public.game_obstacles for select to authenticated using (true);

-- Every keep built on the old 20 x 20 plot moves into the middle of the new
-- one, once (plot_size says which it's on; new keeps start at 32).
-- the first file allowed 0..19; the plot is 0..31 now (BALANCE.land.grid)
alter table public.game_buildings drop constraint if exists game_buildings_x_check;
alter table public.game_buildings drop constraint if exists game_buildings_y_check;
alter table public.game_buildings add constraint game_buildings_x_check check (x between 0 and 31);
alter table public.game_buildings add constraint game_buildings_y_check check (y between 0 and 31);
alter table public.game_profiles add column if not exists plot_size integer not null default 20;
update public.game_buildings b
   set x = b.x + 6, y = b.y + 6
  from public.game_profiles p
 where p.profile_id = b.profile_id and p.plot_size = 20;
update public.game_profiles set plot_size = 32 where plot_size = 20;
alter table public.game_profiles alter column plot_size set default 32;

-- Covers a keep's land, the first time it's needed: every 2 x 2 patch
-- outside the open middle, except the road in from the south and anything
-- already built. Its kind is picked by weight from a hash of the keep and
-- the spot, so it never changes.
create or replace function public.game__ensure_land(p_profile uuid)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  r jsonb;
  g integer;
  ob integer;
  mid integer;
  rx integer;
  rw integer;
  total integer;
begin
  if exists (select 1 from public.game_obstacles where profile_id = p_profile) then
    return;
  end if;
  select rules into r from public.game_land_rules where id = 1;
  if r is null then
    return;
  end if;
  g := (r->>'grid')::integer;
  ob := (r->>'obstacle')::integer;
  mid := (g - (r->>'open')::integer) / 2;
  rx := (r #>> '{road,x}')::integer;
  rw := (r #>> '{road,w}')::integer;
  select sum((value->>'weight')::integer) into total from jsonb_each(r->'kinds');

  insert into public.game_obstacles (profile_id, id, kind, x, y, ring)
  select p_profile, (row_number() over (order by c.gy, c.gx))::smallint, k.kind, c.gx, c.gy, c.ring
  from (
    select gx, gy,
      greatest(
        case when gx < mid then (mid - gx + ob - 1) / ob when gx >= g - mid then (gx - (g - mid)) / ob + 1 else 0 end,
        case when gy < mid then (mid - gy + ob - 1) / ob when gy >= g - mid then (gy - (g - mid)) / ob + 1 else 0 end
      ) as ring,
      mod(abs(hashtext(p_profile::text || ':' || gx || ':' || gy)), total) as h
    from generate_series(0, g - ob, ob) gx cross join generate_series(0, g - ob, ob) gy
  ) c
  cross join lateral (
    select w.kind from (
      select key as kind, sum((value->>'weight')::integer) over (order by key) as hi
      from jsonb_each(r->'kinds')
    ) w
    where c.h < w.hi
    order by w.hi
    limit 1
  ) k
  where c.ring > 0
    and not (c.gy >= g - mid and c.gx + ob > rx and c.gx < rx + rw)
    and not exists (
      select 1 from public.game_buildings b join public.game_building_types t on t.type = b.type
      where b.profile_id = p_profile
        and c.gx < b.x + t.width and b.x < c.gx + ob
        and c.gy < b.y + t.height and b.y < c.gy + ob
    )
  on conflict do nothing;
end;
$$;

-- Inside the plot, and off every obstacle still standing.
create or replace function public.game__land_ok(p_profile uuid, p_x integer, p_y integer, p_w integer, p_h integer)
returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce((
    select p_x >= 0 and p_y >= 0 and p_x + p_w <= (r.rules->>'grid')::integer and p_y + p_h <= (r.rules->>'grid')::integer
       and not exists (
         select 1 from public.game_obstacles o
         where o.profile_id = p_profile and o.cleared_at is null
           and p_x < o.x + (r.rules->>'obstacle')::integer and o.x < p_x + p_w
           and p_y < o.y + (r.rules->>'obstacle')::integer and o.y < p_y + p_h
       )
    from public.game_land_rules r where r.id = 1
  ), p_x >= 0 and p_y >= 0 and p_x + p_w <= 20 and p_y + p_h <= 20);
$$;

-- Fits: on open land and clear of every building.
create or replace function public.game__fits(p_profile uuid, p_type text, p_x integer, p_y integer, p_ignore uuid default null)
returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select public.game__land_ok(p_profile, p_x, p_y, t.width, t.height)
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

-- Clears one obstacle: its ring must be open to this town hall, and it
-- costs gold by its kind and ring (game_land_rules). The land is open at once.
create or replace function public.game_clear_obstacle(p_profile uuid, p_obstacle integer)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_gold integer;
  o public.game_obstacles%rowtype;
  r jsonb;
  v_name text;
  v_cost integer;
  v_need integer;
  v_th integer;
begin
  perform public.game__ensure(p_profile, null);
  select gold into v_gold from public.game_profiles where profile_id = p_profile for update;
  select * into o from public.game_obstacles where profile_id = p_profile and id = p_obstacle for update;
  if o.profile_id is null then
    raise exception 'That isn''t on your land. Reload and try again.';
  end if;
  if o.cleared_at is not null then
    raise exception 'That''s already cleared.';
  end if;
  select rules into r from public.game_land_rules where id = 1;
  v_name := coalesce(r #>> array['kinds', o.kind, 'name'], 'Overgrowth');
  v_cost := (r #> array['kinds', o.kind, 'cost'] ->> (o.ring - 1))::integer;
  v_need := (r -> 'rings' -> (o.ring - 1) ->> 'town_hall')::integer;
  if v_cost is null or v_need is null then
    raise exception 'That can''t be cleared yet.';
  end if;
  v_th := public.game__town_hall(p_profile);
  if v_need > v_th then
    raise exception 'Clearing the % needs a level % town hall: more land opens as the town hall grows.', lower(v_name), v_need;
  end if;
  if v_gold < v_cost then
    raise exception 'Not enough gold: clearing the % costs %, you have %.', lower(v_name), v_cost, v_gold;
  end if;
  update public.game_obstacles set cleared_at = now() where profile_id = p_profile and id = p_obstacle;
  update public.game_profiles set gold = gold - v_cost, updated_at = now() where profile_id = p_profile;
  return jsonb_build_object('obstacle', o.id, 'cost', v_cost, 'wallet', public.game__wallet(p_profile));
end;
$$;

-- Starter defences, as before but on the bigger plot: an archer tower, a
-- cannon and a guard post next to the town hall, three spearmen, a ring of
-- walls. Once per keep (the ledger row 'starter' / 'defenses').
create or replace function public.game__starter_defenses(p_profile uuid)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_th public.game_buildings%rowtype;
  v_grid integer := coalesce((select (rules->>'grid')::integer from public.game_land_rules where id = 1), 20);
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
      from generate_series(0, v_grid - 2) gx cross join generate_series(0, v_grid - 2) gy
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

  select id into v_post from public.game_buildings
   where profile_id = p_profile and type = 'guardpost' order by created_at, id limit 1;
  if v_post is not null then
    insert into public.game_guards (profile_id, post, kind, ready_at)
    select p_profile, v_post, 'spearman', now() from generate_series(1, 3);
  end if;

  v_minx := greatest(v_minx - 1, 0); v_miny := greatest(v_miny - 1, 0);
  v_maxx := least(v_maxx + 1, v_grid - 1); v_maxy := least(v_maxy + 1, v_grid - 1);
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

-- The wallet, the town hall in the middle of the plot, the two starter
-- heroes, the land and the starter defences, the first time a profile
-- plays. On every later call it only makes sure the land is laid out.
create or replace function public.game__ensure(p_profile uuid, p_timezone text default null)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_tz text := 'Africa/Casablanca';
  v_created integer;
  v_grid integer := coalesce((select (rules->>'grid')::integer from public.game_land_rules where id = 1), 20);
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
    perform public.game__ensure_land(p_profile);
    return;
  end if;

  insert into public.game_buildings (profile_id, type, level, x, y)
  values (p_profile, 'townhall', 1, v_grid / 2 - 2, v_grid / 2 - 2);
  perform public.game__ensure_land(p_profile);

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

-- Lay out the land of every keep that already exists.
select public.game__ensure_land(profile_id) from public.game_profiles;

-- The raid's field grows with the plot. MIRRORS serverRules(): version 3,
-- plot 32 (BALANCE.version and BALANCE.battle.plot).
update public.game_battle_rules
   set rules = rules || '{"version": 3, "plot": 32}'::jsonb, updated_at = now()
 where id = 1;

-- ====================================================================
-- Step 2, paths: a stone path is a 1 x 1 building that goes up at once and
-- that villagers walk on. Paths (and, later, decorations) take no part in
-- a raid: game_building_types.in_raids is false for them, and a trigger
-- leaves them out of every raid's snapshot, so the server's destruction %
-- and the battle's always count the same buildings.
-- ====================================================================

alter table public.game_building_types add column if not exists in_raids boolean not null default true;

insert into public.game_building_types (type, name, width, height, max_level, sort) values
  ('path', 'Stone path', 1, 1, 1, 30)
on conflict (type) do update set
  name = excluded.name, width = excluded.width, height = excluded.height,
  max_level = excluded.max_level, sort = excluded.sort;
update public.game_building_types set in_raids = false where type in ('path');

insert into public.game_building_levels
  (type, level, cost, build_seconds, town_hall, hitpoints, damage, range, gold_per_hour, capacity)
values
  ('path', 1, 5, 0, 1, 1, 0, 0, 0, 0)
on conflict (type, level) do update set
  cost = excluded.cost, build_seconds = excluded.build_seconds, town_hall = excluded.town_hall,
  hitpoints = excluded.hitpoints, damage = excluded.damage, range = excluded.range,
  gold_per_hour = excluded.gold_per_hour, capacity = excluded.capacity;

insert into public.game_building_limits (type, town_hall, max_count)
select l.type, th.level, (l.counts)[th.level]
from (values
  ('path', array[150, 200, 250, 300, 350])
) as l(type, counts)
cross join generate_series(1, 5) as th(level)
on conflict (type, town_hall) do update set max_count = excluded.max_count;

-- A raid's snapshot holds only what fights or can be knocked down.
create or replace function public.game__raid_layout()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if new.layout is not null and jsonb_typeof(new.layout) = 'array' then
    new.layout := coalesce((
      select jsonb_agg(e order by ord)
      from jsonb_array_elements(new.layout) with ordinality as x(e, ord)
      where coalesce((select t.in_raids from public.game_building_types t where t.type = e->>'type'), true)
    ), '[]'::jsonb);
  end if;
  return new;
end;
$$;

drop trigger if exists game_attacks_raid_layout on public.game_attacks;
create trigger game_attacks_raid_layout
  before insert on public.game_attacks
  for each row execute function public.game__raid_layout();

-- ====================================================================
-- Step 3a, the village's own buildings: houses, a bakery, a blacksmith and
-- a builder's hut. The keep's builders now live on game_profiles.builders
-- (two to start; a third and fourth are hired with gems at a builder's
-- hut), and a blacksmith takes a share off every upgrade's gold. Those
-- numbers are BALANCE.keep, MIRRORED in game_keep_rules: change both.
-- ====================================================================

create table if not exists public.game_keep_rules (
  id          integer primary key check (id = 1),
  rules       jsonb not null,
  updated_at  timestamptz not null default now()
);
insert into public.game_keep_rules (id, rules) values (1, '{
  "version": 1,
  "builders": { "start": 2, "max": 4, "gems": [60, 150] },
  "blacksmith": { "discount": [5, 6, 7, 8, 10] }
}'::jsonb)
on conflict (id) do update set rules = excluded.rules, updated_at = now();
alter table public.game_keep_rules enable row level security;
drop policy if exists game_keep_rules_read on public.game_keep_rules;
create policy game_keep_rules_read on public.game_keep_rules for select to authenticated using (true);

alter table public.game_profiles add column if not exists builders integer not null default 2 check (builders between 1 and 9);

insert into public.game_building_types (type, name, width, height, max_level, sort) values
  ('house',      'House',          2, 2, 5, 21),
  ('bakery',     'Bakery',         2, 2, 3, 22),
  ('blacksmith', 'Blacksmith',     2, 2, 5, 23),
  ('builderhut', 'Builder''s hut', 2, 2, 3, 24)
on conflict (type) do update set
  name = excluded.name, width = excluded.width, height = excluded.height,
  max_level = excluded.max_level, sort = excluded.sort;

insert into public.game_building_levels
  (type, level, cost, build_seconds, town_hall, hitpoints, damage, range, gold_per_hour, capacity)
values
  ('house', 1,   150,    60, 1, 400, 0, 0, 0, 2),
  ('house', 2,   400,   600, 2, 520, 0, 0, 0, 3),
  ('house', 3,   900,  1800, 3, 660, 0, 0, 0, 4),
  ('house', 4,  2000,  7200, 4, 820, 0, 0, 0, 5),
  ('house', 5,  4000, 21600, 5, 1000, 0, 0, 0, 6),
  ('bakery', 1,   300,   120, 1, 500, 0, 0, 0, 0),
  ('bakery', 2,   900,  1800, 2, 640, 0, 0, 0, 0),
  ('bakery', 3,  2500,  7200, 4, 800, 0, 0, 0, 0),
  ('blacksmith', 1,   500,   300, 2, 550, 0, 0, 0, 0),
  ('blacksmith', 2,  1200,  1800, 2, 700, 0, 0, 0, 0),
  ('blacksmith', 3,  2800,  7200, 3, 880, 0, 0, 0, 0),
  ('blacksmith', 4,  5500, 18000, 4, 1080, 0, 0, 0, 0),
  ('blacksmith', 5, 10000, 43200, 5, 1300, 0, 0, 0, 0),
  ('builderhut', 1,   200,    60, 1, 450, 0, 0, 0, 0),
  ('builderhut', 2,   800,  1800, 3, 600, 0, 0, 0, 0),
  ('builderhut', 3,  2000,  7200, 4, 780, 0, 0, 0, 0)
on conflict (type, level) do update set
  cost = excluded.cost, build_seconds = excluded.build_seconds, town_hall = excluded.town_hall,
  hitpoints = excluded.hitpoints, damage = excluded.damage, range = excluded.range,
  gold_per_hour = excluded.gold_per_hour, capacity = excluded.capacity;

insert into public.game_building_limits (type, town_hall, max_count)
select l.type, th.level, (l.counts)[th.level]
from (values
  ('house',      array[2, 3, 4, 5, 6]),
  ('bakery',     array[1, 1, 1, 1, 1]),
  ('blacksmith', array[0, 1, 1, 1, 1]),
  ('builderhut', array[1, 1, 1, 1, 1])
) as l(type, counts)
cross join generate_series(1, 5) as th(level)
on conflict (type, town_hall) do update set max_count = excluded.max_count;

-- How many builders this keep has.
create or replace function public.game__builders(p_profile uuid)
returns integer
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce((select builders from public.game_profiles where profile_id = p_profile), 2);
$$;

-- % off an upgrade's gold: the finished blacksmith's level, read from the rules.
create or replace function public.game__smith_discount(p_profile uuid)
returns integer
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce((
    select (r.rules #> '{blacksmith,discount}' ->> (least(max(b.level), jsonb_array_length(r.rules #> '{blacksmith,discount}')) - 1))::integer
    from public.game_buildings b, public.game_keep_rules r
    where b.profile_id = p_profile and b.type = 'blacksmith' and b.level >= 1 and r.id = 1
    group by r.rules
  ), 0);
$$;

-- Places a new building (as before; the builders now come from the keep).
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

  if v_lvl.build_seconds > 0 and public.game__busy_builders(p_profile) >= public.game__builders(p_profile) then
    raise exception 'Every builder is busy. Wait for one to finish, or finish one now with gems.';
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

-- Starts the next level of a building: the keep's builders, and the
-- blacksmith's discount off the gold.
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
  v_cost integer;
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

  if v_next.build_seconds > 0 and public.game__busy_builders(p_profile) >= public.game__builders(p_profile) then
    raise exception 'Every builder is busy. Wait for one to finish, or finish one now with gems.';
  end if;

  v_cost := floor(v_next.cost * (100 - public.game__smith_discount(p_profile)) / 100.0)::integer;
  if v_gold < v_cost then
    raise exception 'Not enough gold: level % costs %, you have %.', v_next.level, v_cost, v_gold;
  end if;

  update public.game_profiles set gold = gold - v_cost, updated_at = now() where profile_id = p_profile;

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

-- Hires one more builder at a finished builder's hut, for gems.
create or replace function public.game_hire_builder(p_profile uuid)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  r jsonb;
  v_has integer;
  v_gems integer;
  v_cost integer;
  v_start integer;
  v_max integer;
begin
  perform public.game__ensure(p_profile, null);
  perform public.game__settle(p_profile);
  select builders, gems into v_has, v_gems from public.game_profiles where profile_id = p_profile for update;
  select rules into r from public.game_keep_rules where id = 1;
  v_start := (r #>> '{builders,start}')::integer;
  v_max := (r #>> '{builders,max}')::integer;
  if not exists (select 1 from public.game_buildings where profile_id = p_profile and type = 'builderhut' and level >= 1) then
    raise exception 'Builders need somewhere to live: build a builder''s hut first.';
  end if;
  if v_has >= v_max then
    raise exception 'You have every builder there is (%).', v_max;
  end if;
  v_cost := (r #> '{builders,gems}' ->> (v_has - v_start))::integer;
  if v_cost is null then
    raise exception 'No more builders to hire.';
  end if;
  if v_gems < v_cost then
    raise exception 'Not enough gems: a builder costs %, you have %.', v_cost, v_gems;
  end if;
  update public.game_profiles set gems = gems - v_cost, builders = builders + 1, updated_at = now() where profile_id = p_profile;
  return jsonb_build_object('builders', v_has + 1, 'wallet', public.game__wallet(p_profile));
end;
$$;

-- ====================================================================
-- Step 3b: a farm field, a market, a tavern and a hero hall. A farm takes
-- no part in raids (nothing to knock down but a field).
-- ====================================================================

insert into public.game_building_types (type, name, width, height, max_level, sort) values
  ('farm',     'Farm field', 2, 2, 3, 25),
  ('market',   'Market',     2, 2, 3, 26),
  ('tavern',   'Tavern',     2, 2, 3, 27),
  ('herohall', 'Hero hall',  3, 3, 3, 28)
on conflict (type) do update set
  name = excluded.name, width = excluded.width, height = excluded.height,
  max_level = excluded.max_level, sort = excluded.sort;
update public.game_building_types set in_raids = false where type in ('farm');

insert into public.game_building_levels
  (type, level, cost, build_seconds, town_hall, hitpoints, damage, range, gold_per_hour, capacity)
values
  ('farm', 1,  120,    30, 1, 1, 0, 0, 0, 0),
  ('farm', 2,  500,   900, 2, 1, 0, 0, 0, 0),
  ('farm', 3, 1500,  3600, 3, 1, 0, 0, 0, 0),
  ('market', 1,  600,   600, 2,  600, 0, 0, 0, 0),
  ('market', 2, 1800,  3600, 3,  780, 0, 0, 0, 0),
  ('market', 3, 4500, 14400, 4,  980, 0, 0, 0, 0),
  ('tavern', 1,  500,   300, 1,  650, 0, 0, 0, 0),
  ('tavern', 2, 1500,  3600, 3,  840, 0, 0, 0, 0),
  ('tavern', 3, 4000, 14400, 4, 1060, 0, 0, 0, 0),
  ('herohall', 1, 1000,   600, 2, 1200, 0, 0, 0, 0),
  ('herohall', 2, 3000,  7200, 3, 1500, 0, 0, 0, 0),
  ('herohall', 3, 8000, 28800, 5, 1900, 0, 0, 0, 0)
on conflict (type, level) do update set
  cost = excluded.cost, build_seconds = excluded.build_seconds, town_hall = excluded.town_hall,
  hitpoints = excluded.hitpoints, damage = excluded.damage, range = excluded.range,
  gold_per_hour = excluded.gold_per_hour, capacity = excluded.capacity;

insert into public.game_building_limits (type, town_hall, max_count)
select l.type, th.level, (l.counts)[th.level]
from (values
  ('farm',     array[2, 2, 3, 3, 4]),
  ('market',   array[0, 1, 1, 1, 1]),
  ('tavern',   array[1, 1, 1, 1, 1]),
  ('herohall', array[0, 1, 1, 1, 1])
) as l(type, counts)
cross join generate_series(1, 5) as th(level)
on conflict (type, town_hall) do update set max_count = excluded.max_count;

-- ====================================================================
-- Step 7, the habits shape the village. game_keep_rules version 2 adds
-- `villagers` and `happiness` (BALANCE.keep). game_village now settles the
-- days gone by: every habit done brings a villager, none done sends one
-- away. Happiness comes from the streak, today's habits, a bakery, a
-- tavern and decorations; a happy keep's mines pay a bonus when collected.
-- Decorations (flower beds, lanterns, benches, trees, banners, a fountain)
-- go up at once and take no part in raids.
-- ====================================================================

insert into public.game_keep_rules (id, rules) values (1, '{
  "version": 2,
  "builders": { "start": 2, "max": 4, "gems": [60, 150] },
  "blacksmith": { "discount": [5, 6, 7, 8, 10] },
  "villagers": { "start": 8, "min": 4, "base": 8, "perTownHall": 2 },
  "happiness": {
    "streak": 25, "streakFull": 14, "habits": 30, "noHabits": 15, "bakery": 10, "tavern": 10,
    "decor": 3, "fountain": 9, "decorMax": 25,
    "decorTypes": ["flowerbed", "lantern", "bench", "tree", "banner", "fountain"],
    "happy": 70, "unhappy": 30, "mineBonus": 10
  }
}'::jsonb)
on conflict (id) do update set rules = excluded.rules, updated_at = now();

alter table public.game_profiles add column if not exists villagers integer;
alter table public.game_profiles add column if not exists village_day date;

insert into public.game_building_types (type, name, width, height, max_level, sort) values
  ('flowerbed', 'Flower bed', 1, 1, 1, 31),
  ('lantern',   'Lantern',    1, 1, 1, 32),
  ('bench',     'Bench',      1, 1, 1, 33),
  ('tree',      'Young tree', 1, 1, 1, 34),
  ('banner',    'Banner',     1, 1, 1, 35),
  ('fountain',  'Fountain',   2, 2, 1, 36)
on conflict (type) do update set
  name = excluded.name, width = excluded.width, height = excluded.height,
  max_level = excluded.max_level, sort = excluded.sort;
update public.game_building_types set in_raids = false where type in ('flowerbed', 'lantern', 'bench', 'tree', 'banner', 'fountain');

insert into public.game_building_levels
  (type, level, cost, build_seconds, town_hall, hitpoints, damage, range, gold_per_hour, capacity)
values
  ('flowerbed', 1,  40, 0, 1, 1, 0, 0, 0, 0),
  ('lantern',   1,  80, 0, 1, 1, 0, 0, 0, 0),
  ('bench',     1,  60, 0, 1, 1, 0, 0, 0, 0),
  ('tree',      1,  50, 0, 1, 1, 0, 0, 0, 0),
  ('banner',    1, 100, 0, 1, 1, 0, 0, 0, 0),
  ('fountain',  1, 600, 0, 2, 1, 0, 0, 0, 0)
on conflict (type, level) do update set
  cost = excluded.cost, build_seconds = excluded.build_seconds, town_hall = excluded.town_hall,
  hitpoints = excluded.hitpoints, damage = excluded.damage, range = excluded.range,
  gold_per_hour = excluded.gold_per_hour, capacity = excluded.capacity;

insert into public.game_building_limits (type, town_hall, max_count)
select l.type, th.level, (l.counts)[th.level]
from (values
  ('flowerbed', array[10, 15, 20, 25, 30]),
  ('lantern',   array[6, 10, 14, 18, 22]),
  ('bench',     array[4, 6, 8, 10, 12]),
  ('tree',      array[10, 15, 20, 25, 30]),
  ('banner',    array[4, 6, 8, 10, 12]),
  ('fountain',  array[0, 1, 1, 2, 2])
) as l(type, counts)
cross join generate_series(1, 5) as th(level)
on conflict (type, town_hall) do update set max_count = excluded.max_count;

-- How many the village has room for: the base, more a town hall level, and every finished house.
create or replace function public.game__village_room(p_profile uuid)
returns integer
language sql stable security definer set search_path = public, pg_temp
as $$
  select (r.rules #>> '{villagers,base}')::integer
       + (r.rules #>> '{villagers,perTownHall}')::integer * (public.game__town_hall(p_profile) - 1)
       + coalesce((select sum(l.capacity) from public.game_buildings b
                   join public.game_building_levels l on l.type = b.type and l.level = b.level
                   where b.profile_id = p_profile and b.type = 'house' and b.level >= 1), 0)
  from public.game_keep_rules r where r.id = 1;
$$;

-- Happiness 0-100, and what it's made of.
create or replace function public.game__happiness(p_profile uuid)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  h jsonb := (select rules->'happiness' from public.game_keep_rules where id = 1);
  v_today date := public.game__today(p_profile);
  v_total integer;
  v_done integer;
  v_streak integer;
  v_decor integer;
  p_streak integer;
  p_habits integer;
  p_bakery integer;
  p_tavern integer;
  p_decor integer;
begin
  select count(*) into v_total from public.habits where profile_id = p_profile and active;
  select count(distinct hb.id) into v_done from public.habits hb
    join public.habit_entries e on e.habit_id = hb.id
   where hb.profile_id = p_profile and hb.active and e.date = v_today and e.completed;
  v_streak := greatest(public.game__streak(p_profile, v_today), public.game__streak(p_profile, v_today - 1));
  p_streak := round((h->>'streak')::numeric * least(v_streak, (h->>'streakFull')::integer) / (h->>'streakFull')::numeric)::integer;
  p_habits := case when v_total = 0 then (h->>'noHabits')::integer
                   else round((h->>'habits')::numeric * v_done / v_total)::integer end;
  p_bakery := case when exists (select 1 from public.game_buildings where profile_id = p_profile and type = 'bakery' and level >= 1) then (h->>'bakery')::integer else 0 end;
  p_tavern := case when exists (select 1 from public.game_buildings where profile_id = p_profile and type = 'tavern' and level >= 1) then (h->>'tavern')::integer else 0 end;
  select coalesce(sum(case when b.type = 'fountain' then (h->>'fountain')::integer else (h->>'decor')::integer end), 0) into v_decor
    from public.game_buildings b
   where b.profile_id = p_profile and b.level >= 1
     and b.type in (select jsonb_array_elements_text(h->'decorTypes'));
  p_decor := least(v_decor, (h->>'decorMax')::integer);
  return jsonb_build_object(
    'score', least(100, p_streak + p_habits + p_bakery + p_tavern + p_decor),
    'parts', jsonb_build_object('streak', p_streak, 'habits', p_habits, 'bakery', p_bakery, 'tavern', p_tavern, 'decor', p_decor));
end;
$$;

-- The village's view of the keep, as before, and now: the days gone by
-- settled (a villager more for every day with every habit done, one less
-- for a day with none, within the room), the headcount and the happiness.
create or replace function public.game_village(p_profile uuid)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_today date := public.game__today(p_profile);
  v_minutes integer := coalesce((select (rules->>'attack_minutes')::integer from public.game_battle_rules where id = 1), 10);
  r jsonb := (select rules->'villagers' from public.game_keep_rules where id = 1);
  v_room integer := public.game__village_room(p_profile);
  v_count integer;
  v_day date;
  v_total integer;
  v_done integer;
  v_joined integer := 0;
  v_left integer := 0;
  d date;
begin
  select villagers, village_day into v_count, v_day from public.game_profiles where profile_id = p_profile for update;
  if found and r is not null then
    if v_count is null then
      v_count := least(v_room, (r->>'start')::integer);
      v_day := v_today - 1;
    end if;
    -- every finished day since the last one settled (a month at most)
    for d in select gs::date from generate_series(greatest(v_day + 1, v_today - 30), v_today - 1, interval '1 day') gs loop
      select count(*) into v_total from public.habits where profile_id = p_profile and active and created_at::date <= d;
      select count(distinct hb.id) into v_done from public.habits hb
        join public.habit_entries e on e.habit_id = hb.id
       where hb.profile_id = p_profile and hb.active and e.date = d and e.completed;
      if v_total > 0 and v_done >= v_total and v_count < v_room then
        v_count := v_count + 1; v_joined := v_joined + 1;
      elsif v_total > 0 and v_done = 0 and v_count > (r->>'min')::integer then
        v_count := v_count - 1; v_left := v_left + 1;
      end if;
    end loop;
    v_count := least(v_count, greatest(v_room, (r->>'min')::integer));
    update public.game_profiles set villagers = v_count, village_day = v_today - 1 where profile_id = p_profile;
  end if;

  return jsonb_build_object(
    'habits', (select count(*) from public.habits where profile_id = p_profile and active),
    'done', (select count(distinct h.id) from public.habits h
              join public.habit_entries e on e.habit_id = h.id
             where h.profile_id = p_profile and h.active and e.date = v_today and e.completed),
    'streak', greatest(public.game__streak(p_profile, v_today), public.game__streak(p_profile, v_today - 1)),
    'under_attack', exists (select 1 from public.game_attacks
                             where defender = p_profile and status = 'active'
                               and created_at > now() - make_interval(mins => v_minutes)),
    'visits', (select coalesce(jsonb_agg(jsonb_build_object('by', payload->>'by', 'at', created_at) order by created_at), '[]'::jsonb)
                 from public.game_notifications
                where profile_id = p_profile and type = 'visit' and created_at > now() - interval '12 hours'),
    'villagers', v_count,
    'room', v_room,
    'joined', v_joined,
    'left', v_left,
    'happiness', public.game__happiness(p_profile));
end;
$$;

-- Empties a gold mine (as before); a happy keep gets a bonus on top,
-- as far as the storage allows.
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
  v_bonus integer := 0;
  h jsonb := (select rules->'happiness' from public.game_keep_rules where id = 1);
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
    if h is not null and (public.game__happiness(p_profile)->>'score')::integer >= (h->>'happy')::integer then
      v_bonus := least(floor(v_take * (h->>'mineBonus')::numeric / 100)::integer, v_room - v_take);
    end if;
    update public.game_profiles set gold = gold + v_take + v_bonus, updated_at = now() where profile_id = p_profile;
    update public.game_buildings
       set collected_at = now() - make_interval(secs => ((v_made - v_take) * 3600.0 / v_lvl.gold_per_hour))
     where id = v_b.id;
  end if;

  return jsonb_build_object('collected', v_take + v_bonus, 'bonus', v_bonus, 'wallet', public.game__wallet(p_profile));
end;
$$;

-- ====================================================================
-- Step 8, habit buildings: a library, a training ground, a small mosque
-- and a scribe's desk. Each is linked to one of the profile's habits and
-- built free, once, when that habit's own streak reaches
-- habitBuildings.streak days (game_keep_rules version 3). They can't be
-- bought (no limit rows allow them) and take no part in raids.
-- ====================================================================

insert into public.game_keep_rules (id, rules) values (1, '{
  "version": 3,
  "builders": { "start": 2, "max": 4, "gems": [60, 150] },
  "blacksmith": { "discount": [5, 6, 7, 8, 10] },
  "villagers": { "start": 8, "min": 4, "base": 8, "perTownHall": 2 },
  "happiness": {
    "streak": 25, "streakFull": 14, "habits": 30, "noHabits": 15, "bakery": 10, "tavern": 10,
    "decor": 3, "fountain": 9, "decorMax": 25,
    "decorTypes": ["flowerbed", "lantern", "bench", "tree", "banner", "fountain"],
    "happy": 70, "unhappy": 30, "mineBonus": 10
  },
  "habitBuildings": { "streak": 7, "kinds": ["library", "training", "mosque", "scribe"] }
}'::jsonb)
on conflict (id) do update set rules = excluded.rules, updated_at = now();

insert into public.game_building_types (type, name, width, height, max_level, sort) values
  ('library',  'Library',         2, 2, 1, 41),
  ('training', 'Training ground', 2, 2, 1, 42),
  ('mosque',   'Mosque',          2, 2, 1, 43),
  ('scribe',   'Scribe''s desk',  1, 1, 1, 44)
on conflict (type) do update set
  name = excluded.name, width = excluded.width, height = excluded.height,
  max_level = excluded.max_level, sort = excluded.sort;
update public.game_building_types set in_raids = false where type in ('library', 'training', 'mosque', 'scribe');

insert into public.game_building_levels
  (type, level, cost, build_seconds, town_hall, hitpoints, damage, range, gold_per_hour, capacity)
values
  ('library',  1, 0, 0, 1, 1, 0, 0, 0, 0),
  ('training', 1, 0, 0, 1, 1, 0, 0, 0, 0),
  ('mosque',   1, 0, 0, 1, 1, 0, 0, 0, 0),
  ('scribe',   1, 0, 0, 1, 1, 0, 0, 0, 0)
on conflict (type, level) do update set
  cost = excluded.cost, build_seconds = excluded.build_seconds, town_hall = excluded.town_hall,
  hitpoints = excluded.hitpoints, damage = excluded.damage, range = excluded.range,
  gold_per_hour = excluded.gold_per_hour, capacity = excluded.capacity;

-- Which habit each habit building listens to.
create table if not exists public.game_habit_links (
  profile_id  uuid not null references public.profiles(id) on delete cascade,
  kind        text not null,
  habit_id    uuid not null references public.habits(id) on delete cascade,
  linked_at   timestamptz not null default now(),
  primary key (profile_id, kind)
);
alter table public.game_habit_links enable row level security;
drop policy if exists game_habit_links_read on public.game_habit_links;
create policy game_habit_links_read on public.game_habit_links for select to authenticated using (true);

-- One habit's own streak: days in a row ticked, ending on p_day.
create or replace function public.game__habit_streak(p_habit uuid, p_day date)
returns integer
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  n integer := 0;
begin
  while n < 400 and exists (select 1 from public.habit_entries where habit_id = p_habit and date = p_day - n and completed) loop
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- The habit buildings, what each is linked to, its habit's streak, and whether it's built.
create or replace function public.game_habit_buildings(p_profile uuid)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_today date := public.game__today(p_profile);
  r jsonb := (select rules->'habitBuildings' from public.game_keep_rules where id = 1);
begin
  return jsonb_build_object(
    'needed', (r->>'streak')::integer,
    'kinds', (select coalesce(jsonb_agg(jsonb_build_object(
        'kind', k.kind,
        'habit', l.habit_id,
        'streak', case when l.habit_id is null then 0
                       else greatest(public.game__habit_streak(l.habit_id, v_today), public.game__habit_streak(l.habit_id, v_today - 1)) end,
        'built', exists (select 1 from public.game_buildings b where b.profile_id = p_profile and b.type = k.kind)
      ) order by k.ord), '[]'::jsonb)
      from jsonb_array_elements_text(r->'kinds') with ordinality as k(kind, ord)
      left join public.game_habit_links l on l.profile_id = p_profile and l.kind = k.kind));
end;
$$;

-- Links one of the profile's own habits to a habit building.
create or replace function public.game_link_habit(p_profile uuid, p_kind text, p_habit uuid)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  r jsonb := (select rules->'habitBuildings' from public.game_keep_rules where id = 1);
begin
  perform public.game__ensure(p_profile, null);
  if not (r->'kinds') ? p_kind then
    raise exception 'There is no habit building called "%".', p_kind;
  end if;
  if not exists (select 1 from public.habits where id = p_habit and profile_id = p_profile and active) then
    raise exception 'Pick one of your own habits.';
  end if;
  insert into public.game_habit_links (profile_id, kind, habit_id) values (p_profile, p_kind, p_habit)
  on conflict (profile_id, kind) do update set habit_id = excluded.habit_id, linked_at = now();
  return public.game_habit_buildings(p_profile);
end;
$$;

-- Builds a habit building, free, once its habit's streak is long enough.
create or replace function public.game_build_habit(p_profile uuid, p_kind text, p_x integer, p_y integer)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  r jsonb := (select rules->'habitBuildings' from public.game_keep_rules where id = 1);
  v_habit uuid;
  v_today date;
  v_streak integer;
  v_name text;
  v_row public.game_buildings%rowtype;
begin
  perform public.game__ensure(p_profile, null);
  v_today := public.game__today(p_profile);
  if not (r->'kinds') ? p_kind then
    raise exception 'There is no habit building called "%".', p_kind;
  end if;
  select name into v_name from public.game_building_types where type = p_kind;
  select habit_id into v_habit from public.game_habit_links where profile_id = p_profile and kind = p_kind;
  if v_habit is null then
    raise exception 'Link a habit to the % first.', lower(v_name);
  end if;
  if exists (select 1 from public.game_buildings where profile_id = p_profile and type = p_kind) then
    raise exception 'You already have the %.', lower(v_name);
  end if;
  v_streak := greatest(public.game__habit_streak(v_habit, v_today), public.game__habit_streak(v_habit, v_today - 1));
  if v_streak < (r->>'streak')::integer then
    raise exception 'The % opens at a % day streak of its habit: % so far.', lower(v_name), r->>'streak', v_streak;
  end if;
  if not coalesce(public.game__fits(p_profile, p_kind, p_x, p_y, null), false) then
    raise exception 'That spot is taken. Drag it somewhere clear.';
  end if;
  insert into public.game_buildings (profile_id, type, level, x, y) values (p_profile, p_kind, 1, p_x, p_y)
  returning * into v_row;
  return jsonb_build_object('building', to_jsonb(v_row));
end;
$$;

-- ====================================================================
-- Step 9, a travelling merchant: on some days (merchant.chance, picked
-- from the date, the same for everyone) he sets up at a keep's market and
-- sells a few heroes' cards for gold, each once a day (game_keep_rules
-- version 4). Purchases are rows in the reward ledger (source 'merchant').
-- ====================================================================

insert into public.game_keep_rules (id, rules) values (1, '{
  "version": 4,
  "builders": { "start": 2, "max": 4, "gems": [60, 150] },
  "blacksmith": { "discount": [5, 6, 7, 8, 10] },
  "villagers": { "start": 8, "min": 4, "base": 8, "perTownHall": 2 },
  "happiness": {
    "streak": 25, "streakFull": 14, "habits": 30, "noHabits": 15, "bakery": 10, "tavern": 10,
    "decor": 3, "fountain": 9, "decorMax": 25,
    "decorTypes": ["flowerbed", "lantern", "bench", "tree", "banner", "fountain"],
    "happy": 70, "unhappy": 30, "mineBonus": 10
  },
  "habitBuildings": { "streak": 7, "kinds": ["library", "training", "mosque", "scribe"] },
  "merchant": {
    "chance": 0.35, "items": 3,
    "price": { "common": 250, "rare": 700, "epic": 1800, "legendary": 4500 },
    "cards": { "common": 6, "rare": 4, "epic": 2, "legendary": 1 }
  }
}'::jsonb)
on conflict (id) do update set rules = excluded.rules, updated_at = now();

alter table public.game_rewards drop constraint if exists game_rewards_source_check;
alter table public.game_rewards add constraint game_rewards_source_check
  check (source in ('habit', 'task', 'daily_chest', 'streak_chest', 'starter', 'campaign',
                    'habit_shield', 'season_chest', 'achievement', 'merchant'));

-- Today's merchant at this keep: whether he's here (a market, and the
-- day's draw) and what he sells, with what's already been bought.
create or replace function public.game_merchant(p_profile uuid)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  m jsonb := (select rules->'merchant' from public.game_keep_rules where id = 1);
  v_today date := public.game__today(p_profile);
  v_roll numeric;
  v_market boolean;
begin
  if m is null then
    return jsonb_build_object('here', false);
  end if;
  v_roll := mod(abs(('x' || substr(md5('merchant:' || v_today::text), 1, 8))::bit(32)::integer), 1000) / 1000.0;
  v_market := exists (select 1 from public.game_buildings where profile_id = p_profile and type = 'market' and level >= 1);
  if v_roll >= (m->>'chance')::numeric then
    return jsonb_build_object('here', false, 'market', v_market);
  end if;
  return jsonb_build_object(
    'here', v_market,
    'market', v_market,
    'day', v_today,
    'items', (select coalesce(jsonb_agg(jsonb_build_object(
        'character', ct.key, 'rarity', ct.rarity,
        'price', (m->'price'->>ct.rarity)::integer,
        'cards', (m->'cards'->>ct.rarity)::integer,
        'bought', exists (select 1 from public.game_rewards r
                           where r.profile_id = p_profile and r.source = 'merchant' and r.source_id = ct.key and r.date = v_today)
      ) order by md5(ct.key || v_today::text)), '[]'::jsonb)
      from (select key, rarity from public.game_character_types order by md5(key || v_today::text) limit (m->>'items')::integer) ct));
end;
$$;

-- Buys one of today's offers: the merchant must be here, it must be on
-- his cart, once a day each, for its gold. The cards land like a chest's.
create or replace function public.game_buy_from_merchant(p_profile uuid, p_character text)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_offer jsonb;
  v_item jsonb;
  v_gold integer;
  v_cards jsonb;
begin
  perform public.game__ensure(p_profile, null);
  select gold into v_gold from public.game_profiles where profile_id = p_profile for update;
  v_offer := public.game_merchant(p_profile);
  if not coalesce((v_offer->>'here')::boolean, false) then
    raise exception 'The merchant isn''t at your market today.';
  end if;
  select value into v_item from jsonb_array_elements(v_offer->'items') where value->>'character' = p_character;
  if v_item is null then
    raise exception 'He isn''t selling that today.';
  end if;
  if (v_item->>'bought')::boolean then
    raise exception 'You''ve bought those today already. He''ll have more next time.';
  end if;
  if v_gold < (v_item->>'price')::integer then
    raise exception 'Not enough gold: those cards cost %, you have %.', v_item->>'price', v_gold;
  end if;
  update public.game_profiles set gold = gold - (v_item->>'price')::integer, updated_at = now() where profile_id = p_profile;
  v_cards := public.game__add_cards(p_profile, p_character, (v_item->>'cards')::integer);
  insert into public.game_rewards (profile_id, source, source_id, date, gold, gems, contents)
  values (p_profile, 'merchant', p_character, (v_offer->>'day')::date, 0, 0,
          jsonb_build_object('character', p_character, 'cards', (v_item->>'cards')::integer, 'price', (v_item->>'price')::integer));
  return jsonb_build_object(
    'cards', v_cards,
    'character', (select to_jsonb(c) from public.game_characters c where c.profile_id = p_profile and c.character = p_character),
    'wallet', public.game__wallet(p_profile));
end;
$$;

-- --------------------------------------------------------------------
-- Who may call what.
-- --------------------------------------------------------------------
revoke execute on function public.game__land_ok(uuid, integer, integer, integer, integer) from public, anon, authenticated;
revoke execute on function public.game__ensure_land(uuid) from public, anon, authenticated;
revoke execute on function public.game__raid_layout() from public, anon, authenticated;
revoke execute on function public.game__ensure(uuid, text) from public, anon, authenticated;
revoke execute on function public.game__starter_defenses(uuid) from public, anon, authenticated;
revoke execute on function public.game_clear_obstacle(uuid, integer) from public, anon;
revoke execute on function public.game__builders(uuid) from public, anon, authenticated;
revoke execute on function public.game__smith_discount(uuid) from public, anon, authenticated;
revoke execute on function public.game_build(uuid, text, integer, integer) from public, anon;
revoke execute on function public.game_upgrade(uuid, uuid) from public, anon;
revoke execute on function public.game_hire_builder(uuid) from public, anon;
grant execute on function public.game_build(uuid, text, integer, integer) to authenticated;
grant execute on function public.game_upgrade(uuid, uuid) to authenticated;
grant execute on function public.game_hire_builder(uuid) to authenticated;
revoke execute on function public.game__village_room(uuid) from public, anon, authenticated;
revoke execute on function public.game__happiness(uuid) from public, anon, authenticated;
revoke execute on function public.game_village(uuid) from public, anon;
revoke execute on function public.game_collect(uuid, uuid) from public, anon;
grant execute on function public.game_village(uuid) to authenticated;
grant execute on function public.game_collect(uuid, uuid) to authenticated;
revoke execute on function public.game__habit_streak(uuid, date) from public, anon, authenticated;
revoke execute on function public.game_habit_buildings(uuid) from public, anon;
revoke execute on function public.game_link_habit(uuid, text, uuid) from public, anon;
revoke execute on function public.game_build_habit(uuid, text, integer, integer) from public, anon;
grant execute on function public.game_habit_buildings(uuid) to authenticated;
grant execute on function public.game_link_habit(uuid, text, uuid) to authenticated;
grant execute on function public.game_build_habit(uuid, text, integer, integer) to authenticated;
revoke execute on function public.game_merchant(uuid) from public, anon;
revoke execute on function public.game_buy_from_merchant(uuid, text) from public, anon;
grant execute on function public.game_merchant(uuid) to authenticated;
grant execute on function public.game_buy_from_merchant(uuid, text) to authenticated;
grant execute on function public.game_clear_obstacle(uuid, integer) to authenticated;
revoke execute on function public.game__fits(uuid, text, integer, integer, uuid) from public, anon, authenticated;
revoke execute on function public.game_build_many(uuid, text, jsonb) from public, anon;
revoke execute on function public.game_move_many(uuid, jsonb) from public, anon;
revoke execute on function public.game_upgrade_many(uuid, jsonb) from public, anon;
grant execute on function public.game_build_many(uuid, text, jsonb) to authenticated;
grant execute on function public.game_move_many(uuid, jsonb) to authenticated;
grant execute on function public.game_upgrade_many(uuid, jsonb) to authenticated;
