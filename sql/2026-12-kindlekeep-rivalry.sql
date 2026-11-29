-- ====================================================================
-- 2026-12 — Kindlekeep, the last round: the rivalry
-- Run this whole file once in the Supabase SQL editor, after
-- 2026-11-games.sql, 2026-11-kindlekeep.sql, 2026-11-kindlekeep-attacks.sql
-- and 2026-11-kindlekeep-worlds.sql. Safe to run again (re-running it is
-- also how to rebalance: it upserts the rules row).
--
--   revenge         a raid on you can be answered once, within 24 hours,
--                   ignoring their shield and the day's 3 raids; 2 stars or
--                   more takes back what they stole, plus 25%
--   shields         after a raid on you (4/8/12 hours by its stars), and
--                   4 hours once a day for finishing every habit; attacking
--                   anyone drops your own
--   trophies        won and lost in raids; leagues by trophies; a season a
--                   calendar month, closed by game_season_check whenever
--                   anyone opens the game (no cron on the free plan)
--   notifications   game events for the bell, never the chat: Kindlekeep's
--                   are written here, by these functions; the board games
--                   and the daily challenge write their own rows from the app
--   achievements    unlocked by the server as they happen, a chest each
--
-- Every game table stays read-only to the app, except game_notifications,
-- which the app writes (the board games' moves) and marks read. Notifications
-- are only words on a screen: nothing in them is ever paid out.
-- ====================================================================


-- --------------------------------------------------------------------
-- The numbers. MIRRORS rivalryRules() in js/keep-balance.js
-- ({ version, life: BALANCE.life, rivalry: BALANCE.rivalry }). A raid
-- refuses to start if the two differ, so change both together and bump
-- "version". allow_fake_time is the one key that may differ: true only
-- on a test database, where game_season_check then takes a fake "now".
-- --------------------------------------------------------------------
create table if not exists public.game_rivalry_rules (
  id          integer primary key default 1 check (id = 1),
  rules       jsonb not null,
  updated_at  timestamptz not null default now()
);

insert into public.game_rivalry_rules (id, rules) values (1, '{
  "version": 2,
  "life": {
    "habit_gold": 50,
    "task_gold": 15,
    "task_window_minutes": 60,
    "tasks_per_day": 10,
    "streak_milestones": [3, 7, 14, 30, 60, 100],
    "habit_shield_hours": 4
  },
  "rivalry": {
    "version": 2,
    "replays_kept": 3,
    "trophies": {
      "win": [0, 10, 16, 24],
      "per_100_above": 4,
      "bonus_cap": 12,
      "min_gain": 2,
      "defender_loss_percent": 60,
      "fail_loss": 5,
      "defend_gain": 3
    },
    "leagues": [
      { "key": "bronze", "name": "Bronze", "min": 0 },
      { "key": "silver", "name": "Silver", "min": 100 },
      { "key": "gold", "name": "Gold", "min": 300 },
      { "key": "crystal", "name": "Crystal", "min": 600 },
      { "key": "legend", "name": "Legend", "min": 1000 }
    ],
    "season": {
      "timezone": "Africa/Casablanca",
      "reset_above": 300,
      "keep_percent": 50,
      "chests": {
        "bronze": { "gold": 100, "gems": 2, "rarity": "common", "cards": 6 },
        "silver": { "gold": 200, "gems": 4, "rarity": "rare", "cards": 3 },
        "gold": { "gold": 350, "gems": 8, "rarity": "rare", "cards": 5 },
        "crystal": { "gold": 550, "gems": 14, "rarity": "epic", "cards": 2 },
        "legend": { "gold": 800, "gems": 25, "rarity": "legendary", "cards": 1 }
      }
    },
    "shields": { "hours_by_stars": [0, 4, 8, 12], "max_hours": 24, "warn_minutes": 60 },
    "revenge": { "hours": 24, "min_stars": 2, "bonus_percent": 25 },
    "notifications": { "keep_days": 30 },
    "achievements": [
      { "key": "first_win", "name": "First blood", "blurb": "Win a raid.", "metric": "raid_wins", "goal": 1, "gold": 60, "gems": 2, "rarity": "common", "cards": 5 },
      { "key": "three_star", "name": "First 3-star raid", "blurb": "Flatten a whole keep.", "metric": "three_stars", "goal": 1, "gold": 120, "gems": 5, "rarity": "rare", "cards": 2 },
      { "key": "raids_25", "name": "Warlord", "blurb": "Win 25 raids.", "metric": "raid_wins", "goal": 25, "gold": 300, "gems": 10, "rarity": "epic", "cards": 1 },
      { "key": "revenge_1", "name": "An eye for an eye", "blurb": "Take revenge with 2 stars or more.", "metric": "revenges", "goal": 1, "gold": 80, "gems": 3, "rarity": "common", "cards": 6 },
      { "key": "revenge_10", "name": "Ten revenges", "blurb": "Take revenge ten times.", "metric": "revenges", "goal": 10, "gold": 300, "gems": 12, "rarity": "epic", "cards": 1 },
      { "key": "thief", "name": "Master thief", "blurb": "Steal 5,000 gold in all.", "metric": "gold_stolen", "goal": 5000, "gold": 250, "gems": 8, "rarity": "rare", "cards": 3 },
      { "key": "held_5", "name": "The keep held", "blurb": "Fight off five raids.", "metric": "defenses_held", "goal": 5, "gold": 150, "gems": 5, "rarity": "rare", "cards": 2 },
      { "key": "league_gold", "name": "Gold league", "blurb": "Reach the Gold league.", "metric": "peak_trophies", "goal": 300, "gold": 200, "gems": 8, "rarity": "rare", "cards": 3 },
      { "key": "league_legend", "name": "Legend league", "blurb": "Reach the Legend league.", "metric": "peak_trophies", "goal": 1000, "gold": 600, "gems": 30, "rarity": "legendary", "cards": 1 },
      { "key": "streak_30", "name": "30-day habit streak", "blurb": "Tick a habit 30 days in a row.", "metric": "habit_streak", "goal": 30, "gold": 400, "gems": 15, "rarity": "epic", "cards": 2 },
      { "key": "world_1", "name": "Green Valley freed", "blurb": "Win the first 20 levels.", "metric": "levels_won", "goal": 20, "gold": 150, "gems": 5, "rarity": "rare", "cards": 2 },
      { "key": "level_100", "name": "Level 100", "blurb": "Win all 100 campaign levels.", "metric": "levels_won", "goal": 100, "gold": 600, "gems": 25, "rarity": "legendary", "cards": 1 },
      { "key": "prestige_1", "name": "Prestige 1", "blurb": "Start the campaign again one tier up.", "metric": "prestige", "goal": 1, "gold": 500, "gems": 20, "rarity": "epic", "cards": 3 },
      { "key": "endless_30", "name": "Thirty waves", "blurb": "Survive 30 waves of Endless.", "metric": "endless_best", "goal": 30, "gold": 200, "gems": 8, "rarity": "rare", "cards": 3 },
      { "key": "daily_7", "name": "Map of the week", "blurb": "Win the Daily map seven times.", "metric": "daily_wins", "goal": 7, "gold": 150, "gems": 6, "rarity": "rare", "cards": 2 },
      { "key": "weekly_boss", "name": "World-Eater slain", "blurb": "Win a week against the Weekly boss.", "metric": "weekly_wins", "goal": 1, "gold": 200, "gems": 8, "rarity": "epic", "cards": 1 },
      { "key": "season_1", "name": "First season", "blurb": "See a season through to the end.", "metric": "seasons", "goal": 1, "gold": 100, "gems": 5, "rarity": "common", "cards": 8 }
    ],
    "allow_fake_time": false
  }
}'::jsonb)
on conflict (id) do update
  set rules = jsonb_set(excluded.rules, '{rivalry,allow_fake_time}',
        coalesce(public.game_rivalry_rules.rules #> '{rivalry,allow_fake_time}', 'false'::jsonb)),
      updated_at = now();


-- --------------------------------------------------------------------
-- New columns.
-- --------------------------------------------------------------------
-- peak_trophies: the highest ever (league achievements); season_peak: this
-- season's highest (kept in the season's history).
alter table public.game_profiles add column if not exists peak_trophies integer not null default 0;
alter table public.game_profiles add column if not exists season_peak integer not null default 0;

-- A raid's trophies for the defender (trophies_delta is the attacker's),
-- the shield it left, and on a raid that was answered, the revenge raid.
alter table public.game_attacks add column if not exists defender_trophies_delta integer not null default 0;
alter table public.game_attacks add column if not exists shield_hours integer not null default 0;
alter table public.game_attacks add column if not exists revenge_attack uuid references public.game_attacks(id) on delete set null;
create index if not exists idx_game_attacks_revenge_of on public.game_attacks (revenge_of) where revenge_of is not null;
create index if not exists idx_game_attacks_unseen on public.game_attacks (defender) where defender_seen_at is null and status = 'finished';

-- The ledger learns three sources. Its unique key keeps doing the work:
--   habit_shield  ''            the day        every habit done: the shield
--   season_chest  league        the season     (first of the month)
--   achievement   key           2000-01-01     once ever
alter table public.game_rewards drop constraint if exists game_rewards_source_check;
alter table public.game_rewards add constraint game_rewards_source_check
  check (source in ('habit', 'task', 'daily_chest', 'streak_chest', 'starter', 'campaign',
                    'habit_shield', 'season_chest', 'achievement'));


-- --------------------------------------------------------------------
-- Notifications: the bell. One row per event per profile, newest read
-- first. `key` makes an event happen once (a season's end, a shield's
-- warning); null for events that may repeat. Payloads are small: ids and
-- numbers, and the app writes the words.
-- --------------------------------------------------------------------
create table if not exists public.game_notifications (
  id          uuid primary key default gen_random_uuid(),
  profile_id  uuid not null references public.profiles(id) on delete cascade,
  type        text not null check (length(type) between 1 and 40),
  payload     jsonb not null default '{}'::jsonb check (pg_column_size(payload) <= 2000),
  key         text,
  read_at     timestamptz,
  created_at  timestamptz not null default now(),
  constraint game_notifications_once unique (profile_id, key)
);
create index if not exists idx_game_notifications_profile on public.game_notifications (profile_id, created_at desc);
create index if not exists idx_game_notifications_unread on public.game_notifications (profile_id) where read_at is null;
create index if not exists idx_game_notifications_age on public.game_notifications (created_at);

alter table public.game_notifications enable row level security;
drop policy if exists game_notifications_all on public.game_notifications;
create policy game_notifications_all on public.game_notifications
  for all to authenticated using (true) with check (true);


-- --------------------------------------------------------------------
-- Seasons and achievements. Read-only to the app, like every game table.
-- --------------------------------------------------------------------
create table if not exists public.game_season_state (
  id          integer primary key default 1 check (id = 1),
  season      date not null,             -- the first day of the month now running
  updated_at  timestamptz not null default now()
);

create table if not exists public.game_season_results (
  season      date not null,             -- the first day of the month it was
  profile_id  uuid not null references public.profiles(id) on delete cascade,
  trophies    integer not null,          -- at the end
  peak        integer not null,
  league      text not null,
  rank        integer not null,
  chest       jsonb,                     -- what the season chest held, once opened
  claimed_at  timestamptz,
  created_at  timestamptz not null default now(),
  primary key (season, profile_id)
);

create table if not exists public.game_achievements (
  profile_id  uuid not null references public.profiles(id) on delete cascade,
  key         text not null,
  unlocked_at timestamptz not null default now(),
  chest       jsonb,
  claimed_at  timestamptz,
  primary key (profile_id, key)
);

alter table public.game_rivalry_rules enable row level security;
alter table public.game_season_state enable row level security;
alter table public.game_season_results enable row level security;
alter table public.game_achievements enable row level security;
drop policy if exists game_rivalry_rules_read on public.game_rivalry_rules;
create policy game_rivalry_rules_read on public.game_rivalry_rules for select to authenticated using (true);
drop policy if exists game_season_state_read on public.game_season_state;
create policy game_season_state_read on public.game_season_state for select to authenticated using (true);
drop policy if exists game_season_results_read on public.game_season_results;
create policy game_season_results_read on public.game_season_results for select to authenticated using (true);
drop policy if exists game_achievements_read on public.game_achievements;
create policy game_achievements_read on public.game_achievements for select to authenticated using (true);


-- ====================================================================
-- Helpers (not callable from the app).
-- ====================================================================

create or replace function public.game__rrules()
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$ select rules from public.game_rivalry_rules where id = 1; $$;

-- The league a trophy count is in.
create or replace function public.game__league(p_trophies integer)
returns text
language sql stable security definer set search_path = public, pg_temp
as $$
  select l->>'key'
  from jsonb_array_elements(public.game__rrules()->'rivalry'->'leagues') l
  where (l->>'min')::integer <= greatest(p_trophies, 0)
  order by (l->>'min')::integer desc
  limit 1;
$$;

-- "3h 12m" / "45m": for the sentences the functions raise.
create or replace function public.game__span(p interval)
returns text
language sql immutable
as $$
  select case when p >= interval '1 hour'
    then floor(extract(epoch from p) / 3600)::integer || 'h ' || floor(mod(extract(epoch from p)::numeric, 3600) / 60)::integer || 'm'
    else greatest(1, ceil(extract(epoch from p) / 60))::integer || 'm' end;
$$;

-- The wallet, now with the shield.
create or replace function public.game__wallet(p_profile uuid)
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object('gold', gold, 'gems', gems, 'trophies', trophies, 'shield_until', shield_until)
  from public.game_profiles where profile_id = p_profile;
$$;

-- One notification, once per key (a null key never collides).
create or replace function public.game__notify(p_profile uuid, p_type text, p_payload jsonb, p_key text default null)
returns void
language sql security definer set search_path = public, pg_temp
as $$
  insert into public.game_notifications (profile_id, type, payload, key)
  values (p_profile, p_type, coalesce(p_payload, '{}'::jsonb), p_key)
  on conflict on constraint game_notifications_once do nothing;
$$;

-- Moves trophies, never below 0, and keeps the peaks. Returns the change
-- that really happened (a defender on 2 trophies loses 2, not 10).
create or replace function public.game__trophies(p_profile uuid, p_delta integer)
returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_old integer;
  v_new integer;
begin
  select trophies into v_old from public.game_profiles where profile_id = p_profile for update;
  v_new := greatest(0, v_old + p_delta);
  update public.game_profiles
     set trophies = v_new,
         peak_trophies = greatest(peak_trophies, v_new),
         season_peak = greatest(season_peak, v_new),
         updated_at = now()
   where profile_id = p_profile;
  return v_new - v_old;
end;
$$;

-- A shield. p_stack adds to what's left (the habit shield); otherwise it
-- runs at least p_hours from now (a raid's). Never more than max_hours
-- from now. Returns when it ends.
create or replace function public.game__shield(p_profile uuid, p_hours integer, p_stack boolean)
returns timestamptz
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_max integer := (public.game__rrules()->'rivalry'->'shields'->>'max_hours')::integer;
  v_until timestamptz;
begin
  select shield_until into v_until from public.game_profiles where profile_id = p_profile for update;
  v_until := greatest(coalesce(v_until, now()), now());
  v_until := case when p_stack then v_until + make_interval(hours => p_hours)
                  else greatest(v_until, now() + make_interval(hours => p_hours)) end;
  v_until := least(v_until, now() + make_interval(hours => v_max));
  update public.game_profiles set shield_until = v_until, updated_at = now() where profile_id = p_profile;
  return v_until;
end;
$$;

-- A chest from a prize ({ gold, gems, rarity, cards }), through the ledger:
-- null, and nothing given, if that key has paid already. The cards go to a
-- hero of that rarity the profile doesn't have yet if there is one (the
-- first card unlocks it), else to one it has. `extra` is merged into what's
-- returned, for the chest screen (its kind and title).
create or replace function public.game__grant_prize(
  p_profile uuid, p_source text, p_source_id text, p_date date, p_prize jsonb, p_extra jsonb
)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_id uuid;
  v_gold integer := coalesce((p_prize->>'gold')::integer, 0);
  v_gems integer := coalesce((p_prize->>'gems')::integer, 0);
  v_count integer := coalesce((p_prize->>'cards')::integer, 0);
  v_character text;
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

  if v_count > 0 then
    v_character := coalesce(
      public.game__pick_character(p_profile, p_prize->>'rarity', true),
      public.game__pick_character(p_profile, p_prize->>'rarity', false),
      public.game__pick_character(p_profile, null, false));
    if v_character is not null then
      v_cards := v_cards || public.game__add_cards(p_profile, v_character, v_count);
    end if;
  end if;

  update public.game_profiles set gold = gold + v_gold, gems = gems + v_gems, updated_at = now()
   where profile_id = p_profile;

  v_contents := jsonb_build_object('kind', 'chest', 'gold', v_gold, 'gems', v_gems, 'cards', v_cards)
                || coalesce(p_extra, '{}'::jsonb);
  update public.game_rewards set gold = v_gold, gems = v_gems, contents = v_contents where id = v_id;
  return v_contents;
end;
$$;

-- Everything the achievements (and the rivalry page) count, for one profile.
create or replace function public.game__metrics(p_profile uuid)
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  with r as (select public.game__rrules()->'rivalry' as v),
  a as (
    select
      count(*) filter (where stars >= 1) as raid_wins,
      count(*) filter (where stars = 3) as three_stars,
      count(*) filter (where revenge_of is not null and stars >= (select (v->'revenge'->>'min_stars')::integer from r)) as revenges,
      coalesce(sum(gold_stolen), 0) as gold_stolen
    from public.game_attacks where attacker = p_profile and status = 'finished'
  ),
  t as (select coalesce(max(tier), 0) as tier from public.game_campaign_state where profile_id = p_profile)
  select jsonb_build_object(
    'raid_wins', a.raid_wins,
    'three_stars', a.three_stars,
    'revenges', a.revenges,
    'gold_stolen', a.gold_stolen,
    'defenses_held', (select count(*) from public.game_attacks
                       where defender = p_profile and status = 'finished' and stars = 0 and jsonb_array_length(deploys) > 0),
    'peak_trophies', coalesce((select peak_trophies from public.game_profiles where profile_id = p_profile), 0),
    'habit_streak', greatest(
       public.game__streak(p_profile, public.game__today(p_profile)),
       coalesce((select max(source_id::integer) from public.game_rewards
                  where profile_id = p_profile and source = 'streak_chest' and source_id ~ '^[0-9]+$'), 0)),
    'levels_won', greatest(
       coalesce((select max(n) from (select count(*) as n from public.game_campaign_progress
                  where profile_id = p_profile and stars >= 1 group by tier) s), 0),
       case when t.tier >= 1 then 100 else 0 end),
    'prestige', t.tier,
    'endless_best', coalesce((select max(best) from public.game_campaign_endless where profile_id = p_profile), 0),
    'daily_wins', (select count(*) from public.game_rewards where profile_id = p_profile and source = 'campaign' and source_id = 'daily:win'),
    'weekly_wins', (select count(*) from public.game_rewards where profile_id = p_profile and source = 'daily_chest' and source_id = 'weekly-boss'),
    'seasons', (select count(*) from public.game_season_results where profile_id = p_profile))
  from a, t;
$$;

-- Unlocks whatever has been earned and not unlocked yet, each with a
-- notification. The chest is claimed separately (game_claim_achievement).
create or replace function public.game__achievements(p_profile uuid)
returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_list jsonb := public.game__rrules()->'rivalry'->'achievements';
  v_m jsonb;
  a jsonb;
  v_n integer;
  v_new integer := 0;
begin
  if v_list is null or not exists (select 1 from public.game_profiles where profile_id = p_profile) then
    return 0;
  end if;
  if (select count(*) from public.game_achievements where profile_id = p_profile) >= jsonb_array_length(v_list) then
    return 0;
  end if;
  v_m := public.game__metrics(p_profile);
  for a in select value from jsonb_array_elements(v_list) loop
    if coalesce((v_m->>(a->>'metric'))::numeric, 0) >= (a->>'goal')::numeric then
      insert into public.game_achievements (profile_id, key) values (p_profile, a->>'key') on conflict do nothing;
      get diagnostics v_n = row_count;
      if v_n = 1 then
        perform public.game__notify(p_profile, 'achievement', jsonb_build_object('key', a->>'key'), 'achievement:' || (a->>'key'));
        v_new := v_new + 1;
      end if;
    end if;
  end loop;
  return v_new;
end;
$$;

-- Achievements unlock where their numbers change, so no screen has to ask.
create or replace function public.game__achievements_trigger()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  -- Nested, not one condition: PL/pgSQL would look for new.source on
  -- every table, and only the ledger has it.
  if tg_table_name = 'game_rewards' then
    if not (new.source = 'streak_chest'
            or (new.source = 'campaign' and new.source_id = 'daily:win')
            or (new.source = 'daily_chest' and new.source_id = 'weekly-boss')) then
      return null;
    end if;
  end if;
  perform public.game__achievements(new.profile_id);
  return null;
end;
$$;

drop trigger if exists game_achievements_progress on public.game_campaign_progress;
create trigger game_achievements_progress after insert or update on public.game_campaign_progress
  for each row execute function public.game__achievements_trigger();
drop trigger if exists game_achievements_tier on public.game_campaign_state;
create trigger game_achievements_tier after insert or update on public.game_campaign_state
  for each row execute function public.game__achievements_trigger();
drop trigger if exists game_achievements_endless on public.game_campaign_endless;
create trigger game_achievements_endless after insert or update on public.game_campaign_endless
  for each row execute function public.game__achievements_trigger();
drop trigger if exists game_achievements_rewards on public.game_rewards;
create trigger game_achievements_rewards after insert on public.game_rewards
  for each row execute function public.game__achievements_trigger();
drop trigger if exists game_achievements_seasons on public.game_season_results;
create trigger game_achievements_seasons after insert on public.game_season_results
  for each row execute function public.game__achievements_trigger();

-- Yesterday's daily challenge, once, for the bell: each game goes to its
-- single best score (a tie takes it for nobody), and whoever took more
-- games won the day. Nothing if nobody played.
create or replace function public.game__daily_result(p_profile uuid)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_day date := public.game__today(p_profile) - 1;
  v_games jsonb;
  v_best integer;
  v_winner uuid;
begin
  if exists (select 1 from public.game_notifications where profile_id = p_profile and key = 'daily:' || v_day) then
    return;
  end if;
  if not exists (select 1 from public.game_scores where daily_date = v_day) then
    return;
  end if;
  with s as (
    select game, profile_id, max(score) as score from public.game_scores where daily_date = v_day group by game, profile_id
  ), top as (
    select game, max(score) as best from s group by game
  ), w as (
    select s.game, s.profile_id from s join top on top.game = s.game and s.score = top.best where top.best > 0
  ), taken as (
    select game, (array_agg(profile_id))[1] as profile_id from w group by game having count(*) = 1
  )
  select coalesce(jsonb_object_agg(game, profile_id), '{}'::jsonb) into v_games from taken;

  select max(n) into v_best from (select count(*) as n from jsonb_each_text(v_games) group by value) x;
  if v_best is not null then
    select (array_agg(value::uuid))[1] into v_winner
    from (select value, count(*) as n from jsonb_each_text(v_games) group by value) x
    where n = v_best
    having count(*) = 1;
  end if;
  perform public.game__notify(p_profile, 'daily_result',
    jsonb_build_object('date', v_day, 'winner', v_winner, 'games', v_games), 'daily:' || v_day);
end;
$$;


-- ====================================================================
-- Raids, again: revenge, shields and trophies.
-- ====================================================================

-- p_revenge_of answers a raid on you: once, within revenge.hours of it,
-- not a revenge itself, not counted in the day's raids, through any shield.
-- Any raid drops the attacker's own shield. Returns { attack, rules }.
drop function if exists public.game_attack_start(uuid, uuid, jsonb);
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

  -- The deck: distinct cards the attacker owns, in the order given.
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

  select coalesce(sum((e->>'stock')::integer), 0) into v_mines
  from jsonb_array_elements(v_layout) e where e->>'type' = 'goldmine';
  v_vault := floor(v_gold * (v_rules->>'vault_loot_percent')::numeric / 100)::integer;
  if p_revenge_of is not null then
    -- What a 2-star revenge could take back: what they stole, plus the bonus.
    v_vault := greatest(v_vault, ceil(v_orig.gold_stolen * (100 + (v_rv->'revenge'->>'bonus_percent')::numeric) / 100)::integer);
  end if;
  v_vault := least(v_vault, greatest(v_gold - (v_rules->>'defender_floor')::integer, 0));

  -- Attacking drops your own shield (the app asked first).
  update public.game_profiles set shield_until = null, updated_at = now()
   where profile_id = p_attacker and shield_until is not null;

  insert into public.game_attacks
    (attacker, defender, seed, sim_version, layout, deck, defender_gold, loot_available, revenge_of)
  values
    (p_attacker, p_defender, floor(random() * 2147483647)::integer, (v_rules->>'version')::integer,
     coalesce(v_layout, '[]'::jsonb), v_deck, v_gold,
     v_vault + floor(v_mines * (v_rules->>'mine_loot_percent')::numeric / 100)::integer, p_revenge_of)
  returning * into v_row;

  if p_revenge_of is not null then
    update public.game_attacks set revenge_attack = v_row.id where id = p_revenge_of;
  end if;

  return jsonb_build_object('attack', to_jsonb(v_row), 'rules', v_rules);
end;
$$;


-- Ends a raid with its record, as before (the checks are unchanged), and
-- now also: a revenge of 2+ stars takes back what was stolen plus 25%;
-- trophies move (a raid that dropped no troops moves none); the defender
-- gets a shield by the stars; both get notified; achievements unlock.
create or replace function public.game_attack_finish(p_attacker uuid, p_attack uuid, p_deploys jsonb, p_destroyed jsonb, p_ticks integer)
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
  d jsonb;
  v_ids text[];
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

  -- Replay the energy and the hand, drop by drop.
  v_energy := (r->>'energy_start')::bigint;
  v_max := (r->>'energy_max')::bigint;
  v_regen := (r->>'energy_regen_per_tick')::bigint;
  v_hand := (r->>'hand_size')::integer;
  v_max_ticks := (r->>'ticks_per_second')::integer * (r->>'battle_seconds')::integer;
  v_m := (r->>'margin')::numeric;
  v_p := (r->>'plot')::numeric;
  v_f := v_p + 2 * v_m;
  v_queue := array(select e->>'key' from jsonb_array_elements(a.deck) with ordinality as x(e, ord) order by ord);

  if jsonb_typeof(p_deploys) <> 'array' or jsonb_array_length(p_deploys) > 500 then
    raise exception 'That raid''s record isn''t readable.';
  end if;
  for d in select value from jsonb_array_elements(p_deploys) loop
    v_card := d->>'card';
    v_tick := (d->>'tick')::integer;
    v_x := (d->>'x')::numeric;
    v_y := (d->>'y')::numeric;
    if v_tick is null or v_tick < v_last or v_tick > v_max_ticks or v_x is null or v_y is null then
      raise exception 'That raid''s record is out of order.';
    end if;
    v_energy := least(v_max, v_energy + (v_tick - v_last)::bigint * v_regen);
    v_last := v_tick;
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
    if not (v_x between 0 and v_f and v_y between 0 and v_f
            and (v_x < v_m or v_x > v_m + v_p or v_y < v_m or v_y > v_m + v_p)) then
      raise exception 'That raid dropped troops inside the keep.';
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

  select count(*) filter (where e->>'type' not in ('wall', 'trap')),
         count(*) filter (where e->>'type' not in ('wall', 'trap') and e->>'id' = any(v_ids)),
         coalesce(bool_or(e->>'type' = 'townhall' and e->>'id' = any(v_ids)), false)
    into v_countable, v_down, v_th
  from jsonb_array_elements(a.layout) e;
  v_destruction := case when v_countable = 0 then 0 else floor(100.0 * v_down / v_countable)::integer end;
  v_stars := (v_destruction >= 50)::integer + v_th::integer + (v_destruction = 100)::integer;

  -- Loot: a share of what the defender had when the raid began, scaled by
  -- destruction; a revenge good enough takes back at least what was stolen
  -- plus the bonus. Never below the defender's floor. Plus half of what was
  -- waiting in each mine that fell (as much as is still in it).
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
      -- A full mine's clock first comes forward to the moment it filled, so
      -- taking N gold leaves exactly N less in it.
      update public.game_buildings
         set collected_at = greatest(collected_at, now() - make_interval(secs => v_cap * 3600.0 / v_rate))
                            + make_interval(secs => v_take * 3600.0 / v_rate)
       where id = (m->>'id')::uuid;
      v_mines := v_mines + v_take;
    end if;
  end loop;

  update public.game_profiles set gold = gold - v_vault, updated_at = now() where profile_id = a.defender;
  update public.game_profiles set gold = gold + v_vault + v_mines, updated_at = now() where profile_id = p_attacker;

  -- Trophies. A won raid gains by its stars, more against a keep with more
  -- trophies (less against fewer), and the defender gives up a share of it;
  -- a failed one costs the attacker a few and pays the defender a few. A
  -- raid that dropped no troops moves none. Rounding as Math.round in JS.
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

  -- The defender's shield, by how badly it went.
  v_shield_hours := coalesce((rv->'shields'->'hours_by_stars'->>v_stars)::integer, 0);
  if v_shield_hours > 0 then
    v_until := public.game__shield(a.defender, v_shield_hours, false);
  end if;

  update public.game_attacks
     set status = 'finished',
         deploys = p_deploys,
         destroyed = to_jsonb(v_ids),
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

  -- The defender hears about it (the bell, never the chat), and a raid that
  -- hurt them can be answered.
  perform public.game__notify(a.defender, 'raid', jsonb_build_object(
    'attack', a.id, 'by', p_attacker, 'stars', v_stars, 'pct', v_destruction,
    'gold', a.gold_stolen, 'trophies', v_dgain, 'shield', v_shield_hours, 'revenge', v_revenge), 'raid:' || a.id);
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


-- The defence log's red dot goes once the defender has looked, and with it
-- the bell's lines for those raids.
create or replace function public.game_mark_defenses_seen(p_profile uuid)
returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_n integer;
begin
  update public.game_attacks set defender_seen_at = now()
   where defender = p_profile and status = 'finished' and defender_seen_at is null;
  get diagnostics v_n = row_count;
  update public.game_notifications set read_at = now()
   where profile_id = p_profile and type = 'raid' and read_at is null;
  return v_n;
end;
$$;


-- ====================================================================
-- Real life, again: the same claims, with the amounts from the rules row
-- and, for finishing every habit today, a shield once a day.
-- ====================================================================

create or replace function public.game_claim_habit(p_profile uuid, p_habit uuid, p_date date, p_timezone text default null)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_life jsonb := public.game__rrules()->'life';
  v_gold integer;
  v_today date;
  v_rewards jsonb := '[]'::jsonb;
  v_paid integer;
  v_chest jsonb;
  v_streak integer;
  v_start date;
  v_milestone integer;
  v_hours integer;
  v_until timestamptz;
begin
  perform public.game__ensure(p_profile, p_timezone);
  v_today := public.game__today(p_profile);
  v_gold := coalesce((v_life->>'habit_gold')::integer, 50);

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
  values (p_profile, 'habit', p_habit::text, v_today, v_gold)
  on conflict on constraint game_rewards_once do nothing;
  get diagnostics v_paid = row_count;
  if v_paid = 1 then
    update public.game_profiles set gold = gold + v_gold, updated_at = now() where profile_id = p_profile;
    v_rewards := v_rewards || jsonb_build_object('kind', 'gold', 'amount', v_gold, 'source', 'habit');
  end if;

  -- Every active habit done today: the daily chest, and the habit shield.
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
    v_hours := coalesce((v_life->>'habit_shield_hours')::integer, 0);
    if v_hours > 0 then
      insert into public.game_rewards (profile_id, source, source_id, date, contents)
      values (p_profile, 'habit_shield', '', v_today, jsonb_build_object('hours', v_hours))
      on conflict on constraint game_rewards_once do nothing;
      get diagnostics v_paid = row_count;
      if v_paid = 1 then
        v_until := public.game__shield(p_profile, v_hours, true);
        v_rewards := v_rewards || jsonb_build_object('kind', 'shield', 'hours', v_hours, 'until', v_until);
      end if;
    end if;
  end if;

  -- Streak milestones, keyed by the day this run of the streak began, so a
  -- milestone pays once per run however often today is unticked and ticked.
  v_streak := public.game__streak(p_profile, v_today);
  v_start := v_today - (v_streak - 1);
  for v_milestone in
    select value::integer from jsonb_array_elements_text(coalesce(v_life->'streak_milestones', '[3, 7, 14, 30, 60, 100]'::jsonb))
  loop
    exit when v_milestone > v_streak;
    v_chest := public.game__grant_chest(p_profile, 'streak_chest', v_milestone::text, v_start, v_milestone);
    if v_chest is not null then
      v_rewards := v_rewards || v_chest;
    end if;
  end loop;

  return jsonb_build_object('rewards', v_rewards, 'wallet', public.game__wallet(p_profile), 'streak', v_streak);
end;
$$;

create or replace function public.game_claim_task(p_profile uuid, p_task uuid, p_timezone text default null)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_life jsonb := public.game__rrules()->'life';
  v_gold integer;
  v_today date;
  v_tz text;
  v_created date;
  v_count integer;
  v_paid integer;
  v_rewards jsonb := '[]'::jsonb;
begin
  perform public.game__ensure(p_profile, p_timezone);
  v_today := public.game__today(p_profile);
  v_gold := coalesce((v_life->>'task_gold')::integer, 15);
  select timezone into v_tz from public.game_profiles where profile_id = p_profile;

  select (t.created_at at time zone v_tz)::date into v_created
  from public.tasks t
  where t.id = p_task and t.profile_id = p_profile and t.done
    and t.completed_at is not null
    and t.completed_at > now() - make_interval(mins => coalesce((v_life->>'task_window_minutes')::integer, 60));
  if v_created is null then
    return jsonb_build_object('rewards', v_rewards, 'wallet', public.game__wallet(p_profile), 'reason', 'not_done');
  end if;

  select count(*) into v_count from public.game_rewards
  where profile_id = p_profile and source = 'task'
    and (created_at at time zone v_tz)::date = v_today;
  if v_count >= coalesce((v_life->>'tasks_per_day')::integer, 10) then
    return jsonb_build_object('rewards', v_rewards, 'wallet', public.game__wallet(p_profile), 'reason', 'daily_cap');
  end if;

  insert into public.game_rewards (profile_id, source, source_id, date, gold)
  values (p_profile, 'task', p_task::text, v_created, v_gold)
  on conflict on constraint game_rewards_once do nothing;
  get diagnostics v_paid = row_count;
  if v_paid = 1 then
    update public.game_profiles set gold = gold + v_gold, updated_at = now() where profile_id = p_profile;
    v_rewards := v_rewards || jsonb_build_object('kind', 'gold', 'amount', v_gold, 'source', 'task');
  end if;

  return jsonb_build_object('rewards', v_rewards, 'wallet', public.game__wallet(p_profile));
end;
$$;


-- ====================================================================
-- Seasons. No cron job: whoever opens the game first in a new month
-- closes the last one, for everybody, under a lock.
-- ====================================================================

-- Closes the season if a new month has begun: everyone's result goes into
-- the history, trophies above reset_above keep keep_percent of what's above
-- it, and each profile gets a notification to open its season chest. Also
-- clears notifications older than keep_days. Returns this season, when it
-- ends, the unclaimed chests, the rules and the wallet.
-- p_now is honoured only where the rules allow fake time (a test database).
create or replace function public.game_season_check(p_profile uuid, p_now timestamptz default null)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_rules jsonb := public.game__rrules();
  v_s jsonb := v_rules->'rivalry'->'season';
  v_now timestamptz := case when p_now is not null and coalesce((v_rules->'rivalry'->>'allow_fake_time')::boolean, false)
                            then p_now else now() end;
  v_tz text := coalesce(v_s->>'timezone', 'Africa/Casablanca');
  v_month date := date_trunc('month', v_now at time zone v_tz)::date;
  v_open date;
  v_reset integer;
  v_above integer := (v_s->>'reset_above')::integer;
  v_keep numeric := (v_s->>'keep_percent')::numeric;
  v_league text;
  r record;
begin
  perform public.game__ensure(p_profile, null);
  insert into public.game_season_state (id, season) values (1, v_month) on conflict (id) do nothing;
  select season into v_open from public.game_season_state where id = 1 for update;

  if v_open < v_month then
    for r in
      select profile_id, trophies, greatest(season_peak, trophies) as peak,
             rank() over (order by trophies desc) as rk
      from public.game_profiles
    loop
      v_league := public.game__league(r.trophies);
      insert into public.game_season_results (season, profile_id, trophies, peak, league, rank)
      values (v_open, r.profile_id, r.trophies, r.peak, v_league, r.rk)
      on conflict do nothing;
      v_reset := case when r.trophies > v_above then v_above + floor((r.trophies - v_above) * v_keep / 100)::integer
                      else r.trophies end;
      update public.game_profiles set trophies = v_reset, season_peak = v_reset, updated_at = now()
       where profile_id = r.profile_id;
      perform public.game__notify(r.profile_id, 'season', jsonb_build_object(
        'season', v_open, 'league', v_league, 'trophies', r.trophies, 'reset', v_reset, 'rank', r.rk), 'season:' || v_open);
    end loop;
    update public.game_season_state set season = v_month, updated_at = now() where id = 1;
  end if;

  delete from public.game_notifications
   where created_at < now() - make_interval(days => coalesce((v_rules->'rivalry'->'notifications'->>'keep_days')::integer, 30));

  return jsonb_build_object(
    'season', v_month,
    'ends_at', ((v_month + interval '1 month')::timestamp at time zone v_tz),
    'now', v_now,
    'rules', v_rules,
    'wallet', public.game__wallet(p_profile),
    'unclaimed', (select coalesce(jsonb_agg(jsonb_build_object('season', season, 'league', league, 'trophies', trophies, 'rank', rank)
                                            order by season desc), '[]'::jsonb)
                  from public.game_season_results where profile_id = p_profile and claimed_at is null));
end;
$$;

-- Opens a season's chest, by the league it ended in. Returns { chest, wallet }.
create or replace function public.game_claim_season(p_profile uuid, p_season date)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  s public.game_season_results%rowtype;
  v_prize jsonb;
  v_chest jsonb;
begin
  select * into s from public.game_season_results where profile_id = p_profile and season = p_season for update;
  if s.season is null then
    raise exception 'There''s no season chest for that month.';
  end if;
  if s.claimed_at is not null then
    raise exception 'That season''s chest is already open.';
  end if;
  v_prize := public.game__rrules()->'rivalry'->'season'->'chests'->s.league;
  v_chest := public.game__grant_prize(p_profile, 'season_chest', s.league, p_season, v_prize,
    jsonb_build_object('chest', 'season', 'league', s.league, 'season', p_season, 'trophies', s.trophies));
  update public.game_season_results set claimed_at = now(), chest = v_chest where season = p_season and profile_id = p_profile;
  update public.game_notifications set read_at = coalesce(read_at, now())
   where profile_id = p_profile and key = 'season:' || p_season;
  return jsonb_build_object('chest', v_chest, 'wallet', public.game__wallet(p_profile));
end;
$$;

-- Opens an achievement's chest. Returns { chest, wallet }.
create or replace function public.game_claim_achievement(p_profile uuid, p_key text)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_a public.game_achievements%rowtype;
  v_prize jsonb;
  v_chest jsonb;
begin
  select * into v_a from public.game_achievements where profile_id = p_profile and key = p_key for update;
  if v_a.key is null then
    raise exception 'That achievement isn''t unlocked yet.';
  end if;
  if v_a.claimed_at is not null then
    raise exception 'That chest is already open.';
  end if;
  select value into v_prize from jsonb_array_elements(public.game__rrules()->'rivalry'->'achievements') where value->>'key' = p_key;
  if v_prize is null then
    raise exception 'That achievement doesn''t exist any more.';
  end if;
  v_chest := public.game__grant_prize(p_profile, 'achievement', p_key, date '2000-01-01', v_prize,
    jsonb_build_object('chest', 'achievement', 'achievement', p_key));
  update public.game_achievements set claimed_at = now(), chest = v_chest where profile_id = p_profile and key = p_key;
  update public.game_notifications set read_at = coalesce(read_at, now())
   where profile_id = p_profile and key = 'achievement:' || p_key;
  return jsonb_build_object('chest', v_chest, 'wallet', public.game__wallet(p_profile));
end;
$$;


-- ====================================================================
-- The bell's poll: one small request every 30 seconds from every page.
-- It also writes the notifications that come from time passing (a shield
-- about to end, yesterday's daily challenge), since there's no cron.
-- Returns { unread, turns, raids, revenge, rewards, shield_until, trophies }.
-- ====================================================================
create or replace function public.game_notify_poll(p_profile uuid)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  rv jsonb := public.game__rrules()->'rivalry';
  v_until timestamptz;
begin
  select shield_until into v_until from public.game_profiles where profile_id = p_profile;
  if v_until > now() and v_until <= now() + make_interval(mins => (rv->'shields'->>'warn_minutes')::integer) then
    perform public.game__notify(p_profile, 'shield', jsonb_build_object('until', v_until),
      'shield:' || to_char(v_until at time zone 'UTC', 'YYYYMMDDHH24MISS'));
  end if;
  if exists (select 1 from public.game_profiles where profile_id = p_profile) then
    perform public.game__daily_result(p_profile);
  end if;

  return jsonb_build_object(
    'unread', (select count(*) from public.game_notifications where profile_id = p_profile and read_at is null),
    'turns', (select count(*) from public.game_matches where status = 'active' and turn = p_profile),
    'raids', (select count(*) from public.game_attacks
               where defender = p_profile and status = 'finished' and defender_seen_at is null),
    'revenge', (select count(*) from public.game_attacks
                 where defender = p_profile and status = 'finished' and revenge_of is null and revenge_attack is null
                   and stars >= 1 and finished_at > now() - make_interval(hours => (rv->'revenge'->>'hours')::integer)),
    'rewards', (select count(*) from public.game_season_results where profile_id = p_profile and claimed_at is null)
             + (select count(*) from public.game_achievements where profile_id = p_profile and claimed_at is null),
    'shield_until', case when v_until > now() then v_until end,
    'trophies', (select trophies from public.game_profiles where profile_id = p_profile));
end;
$$;


-- ====================================================================
-- The rivalry page: everything between two profiles, worked out here so
-- the page gets one small answer instead of every raid ever.
-- ====================================================================
create or replace function public.game__rival_side(p_a uuid, p_b uuid)
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  with rv as (select (public.game__rrules()->'rivalry'->'revenge'->>'min_stars')::integer as min_stars),
  x as (
    select
      count(*) filter (where stars >= 1) as wins,
      count(*) as raids,
      coalesce(sum(gold_stolen), 0) as gold,
      count(*) filter (where revenge_of is not null) as revenge_tried,
      count(*) filter (where revenge_of is not null and stars >= (select min_stars from rv)) as revenge_won,
      count(*) filter (where stars = 3) as three_stars
    from public.game_attacks where attacker = p_a and defender = p_b and status = 'finished'
  ),
  seq as (
    select stars >= 1 as w, row_number() over (order by created_at) as rn
    from public.game_attacks where attacker = p_a and defender = p_b and status = 'finished'
  ),
  runs as (
    select count(*) as n from (select w, rn - row_number() over (partition by w order by rn) as grp from seq) g
    where w group by grp
  ),
  st as (select coalesce(max(tier), 0) as tier from public.game_campaign_state where profile_id = p_a),
  pr as (
    select count(*) filter (where stars >= 1) as levels, coalesce(sum(stars + heroic::integer + iron::integer), 0) as stars
    from public.game_campaign_progress where profile_id = p_a and tier = (select tier from st)
  ),
  g as (select trophies, peak_trophies from public.game_profiles where profile_id = p_a)
  select jsonb_build_object(
    'profile', p_a,
    'raid_wins', x.wins,
    'raids', x.raids,
    'gold_stolen', x.gold,
    'revenge_tried', x.revenge_tried,
    'revenge_won', x.revenge_won,
    'three_stars', x.three_stars,
    'best_streak', coalesce((select max(n) from runs), 0),
    'trophies', coalesce((select trophies from g), 0),
    'peak_trophies', coalesce((select peak_trophies from g), 0),
    'tier', st.tier,
    'levels_won', pr.levels,
    'campaign_stars', pr.stars,
    'endless_best', coalesce((select max(best) from public.game_campaign_endless where profile_id = p_a), 0),
    'daily_wins', (select count(*) from public.game_rewards where profile_id = p_a and source = 'campaign' and source_id = 'daily:win'),
    'weekly_wins', (select count(*) from public.game_rewards where profile_id = p_a and source = 'daily_chest' and source_id = 'weekly-boss'))
  from x, st, pr;
$$;

create or replace function public.game_rivalry(p_profile uuid, p_other uuid)
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'me', public.game__rival_side(p_profile, p_other),
    'them', public.game__rival_side(p_other, p_profile),
    'season', (select season from public.game_season_state where id = 1),
    'history', (select coalesce(jsonb_agg(jsonb_build_object('season', season, 'profile', profile_id, 'league', league,
                                                             'trophies', trophies, 'rank', rank, 'claimed', claimed_at is not null)
                                          order by season desc, rank), '[]'::jsonb)
                from (select * from public.game_season_results where profile_id in (p_profile, p_other)
                      order by season desc limit 48) s),
    'achievements', (select coalesce(jsonb_agg(jsonb_build_object('profile', profile_id, 'key', key,
                                                                  'unlocked_at', unlocked_at, 'claimed', claimed_at is not null)), '[]'::jsonb)
                     from public.game_achievements where profile_id in (p_profile, p_other)),
    'metrics', public.game__metrics(p_profile));
$$;


-- --------------------------------------------------------------------
-- Who may call what.
-- --------------------------------------------------------------------
revoke execute on function
  public.game__rrules(), public.game__league(integer), public.game__span(interval),
  public.game__wallet(uuid), public.game__notify(uuid, text, jsonb, text), public.game__trophies(uuid, integer),
  public.game__shield(uuid, integer, boolean), public.game__grant_prize(uuid, text, text, date, jsonb, jsonb),
  public.game__metrics(uuid), public.game__achievements(uuid), public.game__achievements_trigger(),
  public.game__daily_result(uuid), public.game__rival_side(uuid, uuid),
  public.game_attack_start(uuid, uuid, jsonb, uuid),
  public.game_attack_finish(uuid, uuid, jsonb, jsonb, integer),
  public.game_mark_defenses_seen(uuid),
  public.game_claim_habit(uuid, uuid, date, text), public.game_claim_task(uuid, uuid, text),
  public.game_season_check(uuid, timestamptz), public.game_claim_season(uuid, date),
  public.game_claim_achievement(uuid, text), public.game_notify_poll(uuid), public.game_rivalry(uuid, uuid)
from public, anon, authenticated;

grant execute on function
  public.game_attack_start(uuid, uuid, jsonb, uuid),
  public.game_attack_finish(uuid, uuid, jsonb, jsonb, integer),
  public.game_mark_defenses_seen(uuid),
  public.game_claim_habit(uuid, uuid, date, text), public.game_claim_task(uuid, uuid, text),
  public.game_season_check(uuid, timestamptz), public.game_claim_season(uuid, date),
  public.game_claim_achievement(uuid, text), public.game_notify_poll(uuid), public.game_rivalry(uuid, uuid)
to authenticated;
