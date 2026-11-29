-- ====================================================================
-- 2026-12 — Kindlekeep: the living village, and lighter replays
-- Run this whole file once in the Supabase SQL editor, after
-- 2026-12-kindlekeep-rivalry.sql. Safe to run again.
--
-- 1. Replays: only the last 3 finished raids (rivalry.replays_kept) keep
--    their recording. Whenever a raid finishes or is abandoned, every older
--    raid loses its layout (the keep's snapshot, the bulk of a raid row),
--    its deck and its list of what fell. The row itself stays, with its
--    stars, %, gold, trophies and drops, because the rivalry stats,
--    achievements, revenge and the day's raid count are counted from it.
--    Running this file also trims the raids already there.
--
-- 2. The village: one read-only function. The keep asks it on the bell's 30-second beat
-- while the keep is open, and nowhere else:
--   habits / done   today's active habits and how many are ticked
--                   (a festival when all are, a sleepy keep when none are)
--   streak          the overall habit streak, still alive if it reached
--                   yesterday (the statue and the flame)
--   under_attack    a raid on this keep is being played right now
--                   (the bell, red flags, everyone into the town hall)
--   visits          who scouted this keep in the last 12 hours (a messenger
--                   walks in with a heart); written by the scout's app as a
--                   'visit' notification, once a day per visitor
-- It changes nothing.
-- ====================================================================

create or replace function public.game_village(p_profile uuid)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_today date := public.game__today(p_profile);
  v_minutes integer := coalesce((select (rules->>'attack_minutes')::integer from public.game_battle_rules where id = 1), 10);
begin
  return jsonb_build_object(
    'habits', (select count(*) from public.habits where profile_id = p_profile and active),
    'done', (select count(distinct h.id) from public.habits h
              join public.habit_entries e on e.habit_id = h.id
             where h.profile_id = p_profile and h.active and e.date = v_today and e.completed),
    -- a streak ticked up to yesterday is still alive today, before today's tick
    'streak', greatest(public.game__streak(p_profile, v_today), public.game__streak(p_profile, v_today - 1)),
    'under_attack', exists (select 1 from public.game_attacks
                             where defender = p_profile and status = 'active'
                               and created_at > now() - make_interval(mins => v_minutes)),
    'visits', (select coalesce(jsonb_agg(jsonb_build_object('by', payload->>'by', 'at', created_at) order by created_at), '[]'::jsonb)
                 from public.game_notifications
                where profile_id = p_profile and type = 'visit' and created_at > now() - interval '12 hours'));
end;
$$;

revoke execute on function public.game_village(uuid) from public, anon, authenticated;
grant execute on function public.game_village(uuid) to authenticated;


-- ====================================================================
-- Replays: keep the last few, trim the rest.
-- ====================================================================

-- The rule, in the rivalry rules row (MIRRORS BALANCE.rivalry.replays_kept;
-- the rivalry file carries it too, so re-running either keeps it).
update public.game_rivalry_rules
   set rules = jsonb_set(jsonb_set(jsonb_set(rules, '{rivalry,replays_kept}', '3'), '{rivalry,version}', '2'), '{version}', '2'),
       updated_at = now()
 where id = 1;

-- Trims every finished or abandoned raid but the newest few finished ones.
-- An active raid is never touched: its finish reads its own snapshot.
create or replace function public.game__trim_replays()
returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_keep integer := coalesce((public.game__rrules()->'rivalry'->>'replays_kept')::integer, 3);
  v_n integer;
begin
  update public.game_attacks
     set layout = '[]'::jsonb, deck = '[]'::jsonb, destroyed = '[]'::jsonb
   where status <> 'active'
     and jsonb_array_length(layout) > 0
     and id not in (select id from public.game_attacks where status = 'finished'
                    order by finished_at desc nulls last, created_at desc limit v_keep);
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- After a raid ends. The trim doesn't set status, so it can't fire itself.
create or replace function public.game__trim_replays_trigger()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform public.game__trim_replays();
  return null;
end;
$$;

drop trigger if exists game_attacks_trim_replays on public.game_attacks;
create trigger game_attacks_trim_replays
  after update of status on public.game_attacks
  for each row when (old.status = 'active' and new.status in ('finished', 'abandoned'))
  execute function public.game__trim_replays_trigger();

-- The raids already there.
select public.game__trim_replays();

revoke execute on function public.game__trim_replays(), public.game__trim_replays_trigger() from public, anon, authenticated;
