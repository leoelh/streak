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
-- Like every game function: security definer, granted to authenticated
-- only, the client never sends an amount.

-- --------------------------------------------------------------------
-- The plot.
-- --------------------------------------------------------------------
create or replace function public.game__land_ok(p_profile uuid, p_x integer, p_y integer, p_w integer, p_h integer)
returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select p_x >= 0 and p_y >= 0 and p_x + p_w <= 20 and p_y + p_h <= 20;
$$;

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
    v_total := v_total + v_next.cost;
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

-- --------------------------------------------------------------------
-- Who may call what.
-- --------------------------------------------------------------------
revoke execute on function public.game__land_ok(uuid, integer, integer, integer, integer) from public, anon, authenticated;
revoke execute on function public.game__fits(uuid, text, integer, integer, uuid) from public, anon, authenticated;
revoke execute on function public.game_build_many(uuid, text, jsonb) from public, anon;
revoke execute on function public.game_move_many(uuid, jsonb) from public, anon;
revoke execute on function public.game_upgrade_many(uuid, jsonb) from public, anon;
grant execute on function public.game_build_many(uuid, text, jsonb) to authenticated;
grant execute on function public.game_move_many(uuid, jsonb) to authenticated;
grant execute on function public.game_upgrade_many(uuid, jsonb) to authenticated;
