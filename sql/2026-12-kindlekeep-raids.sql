-- Kindlekeep: raids, round 2 (3D raids, more action, raid tickets).
--
-- Run this in the Supabase SQL editor AFTER every other Kindlekeep file
-- (2026-12-kindlekeep-defenders.sql, -rivalry.sql and -village.sql
-- included): it replaces game_attack_start and the raid rules row. It's
-- safe to re-run. If an older game file is ever re-run, run this one again
-- after it.
--
--   1. Raid tickets, instead of 3 raids a day. Each day (the profile's own
--      day, Morocco time by default) starts with `base` tickets; every habit
--      done today adds `per_habit`, finishing all of them adds `all_habits`;
--      at most `max_per_day`, and what's left doesn't carry over. They're
--      counted from the habit rewards' ledger (one 'habit' row per habit per
--      day, the day's 'daily_chest'), so unticking and ticking again, or a
--      past day, earns nothing. A raid spends one (abandoned raids too);
--      revenge is free. game_raid_tickets(profile) says how many are left.
--   2. The raid rules row (game_battle_rules): MIRRORS serverRules() in
--      js/keep-balance.js exactly (tests/raid-sim.mjs checks the two).
--   3. game_attack_start: spends a ticket instead of counting raids.

-- --------------------------------------------------------------------
-- 1. Raid tickets
-- --------------------------------------------------------------------
create or replace function public.game__tickets(p_profile uuid)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  t jsonb := (select rules->'tickets' from public.game_battle_rules where id = 1);
  v_today date := public.game__today(p_profile);
  v_tz text;
  v_habits integer;
  v_all boolean;
  v_earned integer;
  v_spent integer;
begin
  select coalesce(timezone, 'Africa/Casablanca') into v_tz from public.game_profiles where profile_id = p_profile;
  select count(*) into v_habits from public.game_rewards
   where profile_id = p_profile and source = 'habit' and date = v_today;
  v_all := exists (select 1 from public.game_rewards
                    where profile_id = p_profile and source = 'daily_chest' and source_id = '' and date = v_today);
  v_earned := least((t->>'max_per_day')::integer,
                    (t->>'base')::integer + v_habits * (t->>'per_habit')::integer
                    + case when v_all then (t->>'all_habits')::integer else 0 end);
  select count(*) into v_spent from public.game_attacks
   where attacker = p_profile and revenge_of is null
     and (created_at at time zone coalesce(v_tz, 'Africa/Casablanca'))::date = v_today;
  return jsonb_build_object(
    'tickets', greatest(v_earned - v_spent, 0), 'earned', v_earned, 'spent', v_spent,
    'habits', v_habits, 'all_done', v_all, 'rules', t);
end;
$$;

-- How many raid tickets a profile has today, and how they were earned.
create or replace function public.game_raid_tickets(p_profile uuid)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform public.game__ensure(p_profile, null);
  return public.game__tickets(p_profile);
end;
$$;

-- --------------------------------------------------------------------
-- 2. The raid rules: exactly serverRules() (js/keep-balance.js)
-- --------------------------------------------------------------------
-- rules:begin
insert into public.game_battle_rules (id, rules) values (1, '{
  "version": 4,
  "ticks_per_second": 20,
  "battle_seconds": 150,
  "energy_start": 4000,
  "energy_max": 10000,
  "energy_regen_per_tick": 10,
  "hand_size": 4,
  "deck_max": 8,
  "plot": 32,
  "margin": 3,
  "no_drop": 2,
  "star_percent": 60,
  "tickets": {
    "base": 2,
    "per_habit": 1,
    "all_habits": 2,
    "max_per_day": 10
  },
  "attack_minutes": 10,
  "vault_loot_percent": 20,
  "mine_loot_percent": 50,
  "defender_floor": 200,
  "energy": {
    "knight": 3000,
    "archer": 3000,
    "scout": 2000,
    "rogue": 3000,
    "bomber": 4000,
    "healer": 4000,
    "giant": 5000,
    "wizard": 5000,
    "ram": 5000,
    "golem": 8000,
    "shieldmaiden": 4000,
    "firemage": 5000,
    "wallbreaker": 2000,
    "monk": 3000,
    "tamer": 5000,
    "skyrider": 5000,
    "frostwitch": 6000,
    "stonegolem": 8000
  },
  "charge": {
    "knight": 160,
    "archer": 160,
    "scout": 120,
    "rogue": 120,
    "bomber": 200,
    "healer": 200,
    "giant": 200,
    "wizard": 200,
    "ram": 160,
    "golem": 240,
    "shieldmaiden": 160,
    "firemage": 200,
    "wallbreaker": 0,
    "monk": 200,
    "tamer": 200,
    "skyrider": 160,
    "frostwitch": 200,
    "stonegolem": 240
  }
}'::jsonb)
on conflict (id) do update set rules = excluded.rules, updated_at = now();
-- rules:end

-- --------------------------------------------------------------------
-- 3. Starting a raid: a ticket instead of 3 a day
-- --------------------------------------------------------------------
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
  v_tickets jsonb;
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
  -- And one ticket check at a time per attacker.
  perform 1 from public.game_profiles where profile_id = p_attacker for update;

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
    -- A raid costs a ticket (the raid row below is what spends it).
    v_tickets := public.game__tickets(p_attacker);
    if (v_tickets->>'tickets')::integer < 1 then
      raise exception 'No raid tickets left today. Do a habit for +1 raid ticket.';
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

  return jsonb_build_object('attack', to_jsonb(v_row), 'rules', v_rules,
    'tickets', (public.game__tickets(p_attacker)->>'tickets')::integer);
end;
$$;

-- --------------------------------------------------------------------
-- Who may call what
-- --------------------------------------------------------------------
revoke execute on function public.game__tickets(uuid) from public, anon, authenticated;
revoke execute on function public.game_raid_tickets(uuid) from public, anon;
grant execute on function public.game_raid_tickets(uuid) to authenticated;
revoke execute on function public.game_attack_start(uuid, uuid, jsonb, uuid) from public, anon;
grant execute on function public.game_attack_start(uuid, uuid, jsonb, uuid) to authenticated;
