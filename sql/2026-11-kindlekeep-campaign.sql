-- ====================================================================
-- 2026-11 — Kindlekeep, round 3: the campaign
-- Run this whole file once in the Supabase SQL editor, after
-- 2026-11-kindlekeep.sql and 2026-11-kindlekeep-attacks.sql.
-- Safe to run again (re-running it is how the payouts are rebalanced).
--
-- The campaign is a tower-defence battle the browser plays on its own
-- (js/keep-td.js). What it may PAY is decided here, the same as every
-- other gold in the game: the client never sends an amount.
--
--   game_campaign_start   checks the map is unlocked and the hero is
--                         owned, and opens a run (the clock starts).
--   game_campaign_finish  closes the run with the stars the browser says
--                         it earned, and pays:
--                           - each star the first time it's earned on a
--                             map: star_gold, and star_cards hero cards
--                             (a battle's cards come as one stack, for one
--                             hero the profile has)
--                           - any other win: win_gold, at most 3 paid
--                             wins a day across every map
--
-- Postgres can't replay the battle, so a forged "3 stars" can't be told
-- from a real one. What it can't do: finish faster than the map's
-- min_seconds, earn a map's star rewards more than once ever, unlock a map
-- out of order, or earn more than 3 × win_gold a day after that. The most
-- the whole campaign can ever pay is a few hundred gold and some cards:
-- a fraction of a week of habits, so habits stay the way to get rich.
-- ====================================================================


-- The ledger learns a new source. Its unique key keeps doing the work:
--   campaign  source_id = '<map>:star:<n>',  date = 2000-01-01  (once ever)
--   campaign  source_id = 'win:<n>',          date = the day      (n = 1..3)
alter table public.game_rewards drop constraint if exists game_rewards_source_check;
alter table public.game_rewards add constraint game_rewards_source_check
  check (source in ('habit', 'task', 'daily_chest', 'streak_chest', 'starter', 'campaign'));


-- The maps and what they pay. Names and order match js/keep-maps.js; the
-- battle's own numbers (waves, towers, enemies) are BALANCE.campaign.
create table if not exists public.game_campaign_maps (
  key          text primary key,
  name         text not null,
  sort         integer not null unique,
  waves        integer not null check (waves > 0),
  min_seconds  integer not null check (min_seconds >= 0),  -- a win sent sooner than this is refused
  star_gold    integer not null check (star_gold >= 0),    -- the first time each star is earned
  star_cards   integer not null check (star_cards >= 0),
  win_gold     integer not null check (win_gold >= 0)      -- any other win, up to 3 paid a day
);

insert into public.game_campaign_maps (key, name, sort, waves, min_seconds, star_gold, star_cards, win_gold) values
  ('meadow',  'Meadow Road',  1,  6,  90, 30, 2, 10),
  ('river',   'Riverbend',    2,  8, 120, 40, 3, 12),
  ('hollows', 'Twin Hollows', 3, 10, 150, 50, 4, 14),
  ('ember',   'Ember Pass',   4, 12, 180, 70, 5, 18)
on conflict (key) do update set
  name = excluded.name, sort = excluded.sort, waves = excluded.waves, min_seconds = excluded.min_seconds,
  star_gold = excluded.star_gold, star_cards = excluded.star_cards, win_gold = excluded.win_gold;


-- Best stars and wins per map, per profile.
create table if not exists public.game_campaign_progress (
  profile_id  uuid not null references public.profiles(id) on delete cascade,
  map         text not null references public.game_campaign_maps(key) on delete cascade,
  stars       integer not null default 0 check (stars between 0 and 3),
  wins        integer not null default 0 check (wins >= 0),
  updated_at  timestamptz not null default now(),
  primary key (profile_id, map)
);

-- One row per battle: opened by game_campaign_start, closed by game_campaign_finish.
create table if not exists public.game_campaign_runs (
  id           uuid primary key default gen_random_uuid(),
  profile_id   uuid not null references public.profiles(id) on delete cascade,
  map          text not null references public.game_campaign_maps(key) on delete cascade,
  hero         text references public.game_character_types(key),
  status       text not null default 'active' check (status in ('active', 'won', 'lost', 'abandoned')),
  stars        integer check (stars between 0 and 3),
  started_at   timestamptz not null default now(),
  finished_at  timestamptz
);
create index if not exists idx_game_campaign_runs_profile on public.game_campaign_runs (profile_id, started_at desc);


-- Read for anyone signed in, write for no one: only the functions below.
do $$
declare
  t text;
begin
  foreach t in array array['game_campaign_maps', 'game_campaign_progress', 'game_campaign_runs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_read', t);
    execute format('create policy %I on public.%I for select to authenticated using (true)', t || '_read', t);
  end loop;
end $$;


-- Opens a battle. Refuses a map that isn't unlocked yet (the one before it
-- needs a star) and a hero the profile doesn't have. Any battle this
-- profile left open is abandoned.
create or replace function public.game_campaign_start(p_profile uuid, p_map text, p_hero text default null)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_map public.game_campaign_maps%rowtype;
  v_prev text;
  v_run uuid;
begin
  perform public.game__ensure(p_profile, null);
  select * into v_map from public.game_campaign_maps where key = p_map;
  if not found then
    raise exception 'That map doesn''t exist.' using errcode = 'P0001';
  end if;
  select key into v_prev from public.game_campaign_maps where sort < v_map.sort order by sort desc limit 1;
  if v_prev is not null and not exists (
    select 1 from public.game_campaign_progress where profile_id = p_profile and map = v_prev and stars >= 1
  ) then
    raise exception 'Win the map before this one to unlock it.' using errcode = 'P0001';
  end if;
  if p_hero is not null and not exists (
    select 1 from public.game_characters where profile_id = p_profile and character = p_hero
  ) then
    raise exception 'You don''t have that hero yet.' using errcode = 'P0001';
  end if;

  update public.game_campaign_runs set status = 'abandoned', finished_at = now()
   where profile_id = p_profile and status = 'active';
  insert into public.game_campaign_runs (profile_id, map, hero) values (p_profile, p_map, p_hero)
  returning id into v_run;
  return jsonb_build_object('run', v_run, 'map', p_map);
end;
$$;


-- Closes a battle. p_stars 0 is a loss. Returns what was paid, the new
-- wallet and the map's best stars.
create or replace function public.game_campaign_finish(p_profile uuid, p_run uuid, p_stars integer)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_run public.game_campaign_runs%rowtype;
  v_map public.game_campaign_maps%rowtype;
  v_today date;
  v_prev integer;
  v_best integer;
  v_gold integer := 0;
  v_paid integer;
  v_stars_paid integer := 0;
  v_wins integer;
  v_hero text;
  v_rewards jsonb := '[]'::jsonb;
  k integer;
begin
  select * into v_run from public.game_campaign_runs
   where id = p_run and profile_id = p_profile for update;
  if not found then
    raise exception 'That battle isn''t yours.' using errcode = 'P0001';
  end if;
  if v_run.status <> 'active' then
    raise exception 'That battle is already over.' using errcode = 'P0001';
  end if;
  select * into v_map from public.game_campaign_maps where key = v_run.map;
  select coalesce((select stars from public.game_campaign_progress where profile_id = p_profile and map = v_run.map), 0) into v_prev;

  if coalesce(p_stars, 0) = 0 then
    update public.game_campaign_runs set status = 'lost', stars = 0, finished_at = now() where id = p_run;
    return jsonb_build_object('rewards', v_rewards, 'wallet', public.game__wallet(p_profile), 'stars', 0, 'best', v_prev);
  end if;
  if p_stars not between 1 and 3 then
    raise exception 'A battle earns 1 to 3 stars.' using errcode = 'P0001';
  end if;
  -- Too quick to be real, or left open far too long: nothing moves.
  if now() - v_run.started_at < make_interval(secs => v_map.min_seconds)
     or now() - v_run.started_at > interval '90 minutes' then
    update public.game_campaign_runs set status = 'abandoned', finished_at = now() where id = p_run;
    return jsonb_build_object('rewards', v_rewards, 'wallet', public.game__wallet(p_profile), 'stars', 0, 'best', v_prev, 'reason', 'too_quick');
  end if;

  v_today := public.game__today(p_profile);

  -- New stars pay once ever: gold for each, and their cards together as one
  -- stack for one hero the profile has.
  select character into v_hero from public.game_characters where profile_id = p_profile order by random() limit 1;
  for k in (v_prev + 1)..p_stars loop
    insert into public.game_rewards (profile_id, source, source_id, date, gold, contents)
    values (p_profile, 'campaign', v_run.map || ':star:' || k, date '2000-01-01', v_map.star_gold,
            jsonb_build_object('character', v_hero, 'cards', v_map.star_cards))
    on conflict on constraint game_rewards_once do nothing;
    get diagnostics v_paid = row_count;
    if v_paid = 1 then
      v_gold := v_gold + v_map.star_gold;
      v_stars_paid := v_stars_paid + 1;
    end if;
  end loop;
  if v_stars_paid > 0 and v_hero is not null and v_map.star_cards > 0 then
    perform public.game__add_cards(p_profile, v_hero, v_map.star_cards * v_stars_paid);
    v_rewards := v_rewards || jsonb_build_object('kind', 'cards', 'character', v_hero, 'count', v_map.star_cards * v_stars_paid);
  end if;

  -- A win with no new star: a little gold, three times a day at most.
  if p_stars <= v_prev then
    select count(*) into v_wins from public.game_rewards
     where profile_id = p_profile and source = 'campaign' and date = v_today and source_id like 'win:%';
    if v_wins < 3 then
      insert into public.game_rewards (profile_id, source, source_id, date, gold)
      values (p_profile, 'campaign', 'win:' || (v_wins + 1), v_today, v_map.win_gold)
      on conflict on constraint game_rewards_once do nothing;
      get diagnostics v_paid = row_count;
      if v_paid = 1 then v_gold := v_gold + v_map.win_gold; end if;
    end if;
  end if;

  if v_gold > 0 then
    update public.game_profiles set gold = gold + v_gold, updated_at = now() where profile_id = p_profile;
    v_rewards := jsonb_build_array(jsonb_build_object('kind', 'gold', 'amount', v_gold, 'source', 'campaign')) || v_rewards;
  end if;

  insert into public.game_campaign_progress (profile_id, map, stars, wins)
  values (p_profile, v_run.map, p_stars, 1)
  on conflict (profile_id, map) do update
    set stars = greatest(public.game_campaign_progress.stars, excluded.stars),
        wins = public.game_campaign_progress.wins + 1,
        updated_at = now()
  returning stars into v_best;
  update public.game_campaign_runs set status = 'won', stars = p_stars, finished_at = now() where id = p_run;

  return jsonb_build_object('rewards', v_rewards, 'wallet', public.game__wallet(p_profile), 'stars', p_stars, 'best', v_best,
    'new_stars', greatest(0, p_stars - v_prev));
end;
$$;


revoke execute on function
  public.game_campaign_start(uuid, text, text),
  public.game_campaign_finish(uuid, uuid, integer)
from public, anon, authenticated;

grant execute on function
  public.game_campaign_start(uuid, text, text),
  public.game_campaign_finish(uuid, uuid, integer)
to authenticated;
