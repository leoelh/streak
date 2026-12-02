-- Kindlekeep: no two buildings on the same tiles.
--
-- Run this in the Supabase SQL editor after every other Kindlekeep file
-- (2026-12-kindlekeep-village.sql included: it uses game__fits). It replaces
-- no function and is safe to re-run.
--
--   1. The data: any building whose footprint overlaps another's in the same
--      keep is moved, newest first, to the nearest spot where it fits
--      (game__fits: on open land, clear of every other building). Nothing is
--      deleted or paid. What moved, from where to where, is listed in the
--      editor's messages (raise notice); one that finds no room anywhere is
--      listed and left where it is.
--   2. game__overlap_check: a constraint trigger on every new building and
--      every move, checked at the end of the transaction (deferred), so a
--      selection can still slide along itself in game_move_many, but no
--      layout that overlaps can ever be saved, whatever writes it.

-- --------------------------------------------------------------------
-- 1. The data
-- --------------------------------------------------------------------
do $$
declare
  v_b record;
  v_spot record;
  v_moved integer := 0;
  v_stuck integer := 0;
  v_grid integer := coalesce((select (rules->>'grid')::integer from public.game_land_rules where id = 1), 32);
begin
  for v_b in
    select b.id, b.profile_id, b.type, b.x, b.y, t.width, t.height
    from public.game_buildings b
    join public.game_building_types t on t.type = b.type
    order by b.created_at desc, b.id desc
  loop
    -- still overlapping something? (an earlier move may already have cleared it)
    if not exists (
      select 1 from public.game_buildings o join public.game_building_types ot on ot.type = o.type
      where o.profile_id = v_b.profile_id and o.id <> v_b.id
        and v_b.x < o.x + ot.width and o.x < v_b.x + v_b.width
        and v_b.y < o.y + ot.height and o.y < v_b.y + v_b.height
    ) then
      continue;
    end if;
    select gx, gy into v_spot
    from generate_series(0, v_grid - v_b.width) gx cross join generate_series(0, v_grid - v_b.height) gy
    where public.game__fits(v_b.profile_id, v_b.type, gx, gy, v_b.id)
    order by (gx - v_b.x) * (gx - v_b.x) + (gy - v_b.y) * (gy - v_b.y), gy, gx
    limit 1;
    if v_spot.gx is null then
      v_stuck := v_stuck + 1;
      raise notice 'No free spot for the % at %, % (profile %): left where it is', v_b.type, v_b.x, v_b.y, v_b.profile_id;
      continue;
    end if;
    update public.game_buildings set x = v_spot.gx, y = v_spot.gy where id = v_b.id;
    v_moved := v_moved + 1;
    raise notice 'Moved the % (profile %) from %, % to %, %', v_b.type, v_b.profile_id, v_b.x, v_b.y, v_spot.gx, v_spot.gy;
  end loop;
  raise notice 'Overlapping buildings moved: %, left (no room): %', v_moved, v_stuck;
end;
$$;

-- --------------------------------------------------------------------
-- 2. No overlap is ever saved
-- --------------------------------------------------------------------
create or replace function public.game__overlap_check()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_x integer;
  v_y integer;
  v_w integer;
  v_h integer;
  v_other text;
begin
  -- the row as it is now, at the end of the transaction (it may have moved again, or gone)
  select b.x, b.y, t.width, t.height into v_x, v_y, v_w, v_h
  from public.game_buildings b join public.game_building_types t on t.type = b.type
  where b.id = new.id;
  if not found then
    return null;
  end if;
  select o.type into v_other
  from public.game_buildings o join public.game_building_types ot on ot.type = o.type
  where o.profile_id = new.profile_id and o.id <> new.id
    and v_x < o.x + ot.width and o.x < v_x + v_w
    and v_y < o.y + ot.height and o.y < v_y + v_h
  limit 1;
  if v_other is not null then
    raise exception 'That spot is taken (a % is there). Move it somewhere clear.', v_other;
  end if;
  return null;
end;
$$;
revoke all on function public.game__overlap_check() from public, anon, authenticated;

drop trigger if exists game_buildings_no_overlap on public.game_buildings;
create constraint trigger game_buildings_no_overlap
  after insert or update of x, y on public.game_buildings
  deferrable initially deferred
  for each row execute function public.game__overlap_check();
