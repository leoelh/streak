-- Kindlekeep: building limits that can't be bypassed.
--
-- Run this in the Supabase SQL editor after every other Kindlekeep file.
-- It replaces no function, so it can also be re-run at any time (safe:
-- create or replace / drop trigger if exists, and the data fix only ever
-- finds something once).
--
-- The bug: the Build bar showed "Watchtower 3/2". Each game function checks
-- the town hall's limit before it inserts, but the check lived only in those
-- functions: anything that inserted a building another way (a future
-- function, a one-off script, a test seed run against the real database)
-- skipped it, and a row over the limit then stayed for good. On the app's
-- side, a build that finished while the keep was being re-read (the app
-- coming back to the foreground) also added the new building twice to the
-- list it counts from (fixed in js/keep.js: buildings merge by id).
--
--   1. The data: buildings stacked on the very same tile as one of their own
--      kind are removed (the newest go; they can't both stand there), then
--      anything still over its town hall's limit, newest first. Each one
--      removed pays back every level's cost into the keep's gold, and its
--      guards (a guard post's) move to the keep's oldest guard post left.
--      What was done is listed in the editor's messages (raise notice).
--   2. game__limit_check: a trigger before every insert into game_buildings.
--      It locks the keep's game_profiles row (so two inserts can't both pass
--      the count at once), then refuses a building its town hall doesn't
--      allow. A type with no rows in game_building_limits (the habit
--      buildings, which game_build_habit allows once each) isn't counted.

-- --------------------------------------------------------------------
-- 1. The data
-- --------------------------------------------------------------------
do $$
declare
  v_row record;
  v_refund integer;
  v_post uuid;
  v_removed integer := 0;
begin
  for v_row in
    -- stacked on the same tile as an older one of the same kind
    select b.id, b.profile_id, b.type, b.level, b.upgrading_to, b.x, b.y, 'stacked on another' as why
    from public.game_buildings b
    where exists (
      select 1 from public.game_buildings o
      where o.profile_id = b.profile_id and o.type = b.type and o.x = b.x and o.y = b.y
        and (o.created_at, o.id) < (b.created_at, b.id))
    order by b.created_at desc
  loop
    v_refund := coalesce((select sum(cost) from public.game_building_levels
                          where type = v_row.type and level between 1 and greatest(v_row.level, coalesce(v_row.upgrading_to, 0), 1)), 0);
    if v_row.type = 'guardpost' then
      select id into v_post from public.game_buildings
       where profile_id = v_row.profile_id and type = 'guardpost' and id <> v_row.id order by created_at, id limit 1;
      if v_post is not null then
        update public.game_guards set post = v_post where post = v_row.id;
      end if;
    end if;
    delete from public.game_buildings where id = v_row.id;
    update public.game_profiles set gold = gold + v_refund, updated_at = now() where profile_id = v_row.profile_id;
    v_removed := v_removed + 1;
    raise notice 'Removed a % at %, % (%): % gold paid back to profile %', v_row.type, v_row.x, v_row.y, v_row.why, v_refund, v_row.profile_id;
  end loop;

  for v_row in
    -- over the town hall's limit: the newest go first
    select r.id, r.profile_id, r.type, r.level, r.upgrading_to, r.x, r.y, r.n, r.max_count
    from (
      select b.*, row_number() over (partition by b.profile_id, b.type order by b.created_at, b.id) as n, l.max_count
      from public.game_buildings b
      join public.game_building_limits l
        on l.type = b.type and l.town_hall = public.game__town_hall(b.profile_id)
      where b.type <> 'townhall'
    ) r
    where r.n > r.max_count
    order by r.created_at desc
  loop
    v_refund := coalesce((select sum(cost) from public.game_building_levels
                          where type = v_row.type and level between 1 and greatest(v_row.level, coalesce(v_row.upgrading_to, 0), 1)), 0);
    if v_row.type = 'guardpost' then
      select id into v_post from public.game_buildings
       where profile_id = v_row.profile_id and type = 'guardpost' and id <> v_row.id order by created_at, id limit 1;
      if v_post is not null then
        update public.game_guards set post = v_post where post = v_row.id;
      end if;
    end if;
    delete from public.game_buildings where id = v_row.id;
    update public.game_profiles set gold = gold + v_refund, updated_at = now() where profile_id = v_row.profile_id;
    v_removed := v_removed + 1;
    raise notice 'Removed a % at %, % (number % of % allowed): % gold paid back to profile %',
      v_row.type, v_row.x, v_row.y, v_row.n, v_row.max_count, v_refund, v_row.profile_id;
  end loop;
  raise notice 'Buildings over their limit removed: %', v_removed;
end;
$$;

-- --------------------------------------------------------------------
-- 2. The limit, on every insert
-- --------------------------------------------------------------------
create or replace function public.game__limit_check()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_th integer;
  v_max integer;
  v_count integer;
  v_name text;
begin
  -- one insert at a time per keep: the count below can't be raced
  perform 1 from public.game_profiles where profile_id = new.profile_id for update;
  if new.type = 'townhall' then
    if exists (select 1 from public.game_buildings where profile_id = new.profile_id and type = 'townhall') then
      raise exception 'A keep has one town hall. Upgrade it instead.';
    end if;
    return new;
  end if;
  if not exists (select 1 from public.game_building_limits where type = new.type) then
    return new;
  end if;
  v_th := public.game__town_hall(new.profile_id);
  select max_count into v_max from public.game_building_limits where type = new.type and town_hall = v_th;
  select count(*) into v_count from public.game_buildings where profile_id = new.profile_id and type = new.type;
  if v_count >= coalesce(v_max, 0) then
    select lower(name) into v_name from public.game_building_types where type = new.type;
    raise exception 'A level % town hall allows % % (you have %). Upgrade the town hall for more.',
      v_th, coalesce(v_max, 0), coalesce(v_name, new.type), v_count;
  end if;
  return new;
end;
$$;
revoke all on function public.game__limit_check() from public, anon, authenticated;

drop trigger if exists game_buildings_limit on public.game_buildings;
create trigger game_buildings_limit
  before insert on public.game_buildings
  for each row execute function public.game__limit_check();
