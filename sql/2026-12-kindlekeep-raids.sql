-- Kindlekeep: raids, round 2 (3D raids, more action, raid tickets).
--
-- Run this in the Supabase SQL editor AFTER every other Kindlekeep file
-- (2026-12-kindlekeep-defenders.sql, -rivalry.sql and -village.sql
-- included): it replaces game_attack_start, game_attack_finish and the raid rules row. It's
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
--   4. game_attacks.tools: the attacker's town hall when the raid started
--      (a trigger fills it), which decides its spells and siege.
--   5. game_attack_finish: checks the new record: energy refills faster in
--      the last minute; specials recharge (a cooldown after each use);
--      spells ('spell:<key>': no energy, the town hall's allowance, on the
--      field), siege ('siege:<key>': energy, the allowance, clear of the
--      keep) and Charge! ('charge': with troops down, once a cooldown).
--      Loot, the 200 floor, trophies and the shield are as before.
--   6. A raid's length grows with the village (round 3 of the raids):
--      game__raid_seconds(layout, rules) from the town hall's level and how
--      many buildings count toward the % (the rules' `duration`), the same
--      sum as raidSeconds() in js/keep-balance.js. game_attack_start keeps it
--      on the raid (game_attacks.seconds); game_attack_finish checks the
--      record against it, and the last minute's faster energy starts
--      `last_minute` seconds before that raid's end.

-- --------------------------------------------------------------------
-- 0. How long a raid lasts: by the village raided
-- --------------------------------------------------------------------
-- min + per_town_hall × (town hall - 1) + per_building × (buildings past
-- free_buildings), rounded down to step, between min and max. Buildings are
-- the ones that count toward the % (walls, traps and tar pits don't).
-- Exactly raidSeconds() in js/keep-balance.js.
create or replace function public.game__raid_seconds(p_layout jsonb, p_rules jsonb)
returns integer
language sql immutable set search_path = public, pg_temp
as $$
  with d as (select p_rules->'duration' as j),
  v as (
    select coalesce(max((e->>'level')::integer) filter (where e->>'type' = 'townhall'), 1) as th,
           count(*) filter (where e->>'type' not in ('wall', 'trap', 'bombtrap', 'tarpit'))::integer as n
    from jsonb_array_elements(coalesce(p_layout, '[]'::jsonb)) e
  )
  select greatest((j->>'min')::integer, least((j->>'max')::integer,
           (((j->>'min')::integer + (j->>'per_town_hall')::integer * (greatest(th, 1) - 1)
             + (j->>'per_building')::integer * greatest(0, n - (j->>'free_buildings')::integer))
            / (j->>'step')::integer) * (j->>'step')::integer))
  from d, v;
$$;
revoke all on function public.game__raid_seconds(jsonb, jsonb) from public, anon, authenticated;

alter table public.game_attacks add column if not exists seconds integer;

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
  "version": 5,
  "ticks_per_second": 20,
  "duration": {
    "min": 180,
    "max": 300,
    "step": 15,
    "per_town_hall": 15,
    "per_building": 2,
    "free_buildings": 12
  },
  "energy_start": 5000,
  "energy_max": 11000,
  "energy_regen_per_tick": 10,
  "last_minute": 60,
  "energy_boost_regen_per_tick": 20,
  "hand_size": 4,
  "deck_max": 8,
  "plot": 32,
  "margin": 3,
  "no_drop": 2,
  "star_percent": 50,
  "level_growth": 1.18,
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
    "stonegolem": 8000,
    "shadow": 3000,
    "captain": 5000,
    "necromancer": 5000,
    "berserker": 4000,
    "paladin": 7000,
    "sniper": 4000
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
    "stonegolem": 240,
    "shadow": 120,
    "captain": 160,
    "necromancer": 200,
    "berserker": 160,
    "paladin": 240,
    "sniper": 160
  },
  "cooldown": {
    "knight": 160,
    "archer": 160,
    "scout": 160,
    "rogue": 160,
    "bomber": 200,
    "healer": 200,
    "giant": 200,
    "wizard": 200,
    "ram": 160,
    "golem": 240,
    "shieldmaiden": 160,
    "firemage": 200,
    "wallbreaker": 160,
    "monk": 200,
    "tamer": 200,
    "skyrider": 160,
    "frostwitch": 200,
    "stonegolem": 240,
    "shadow": 160,
    "captain": 160,
    "necromancer": 200,
    "berserker": 160,
    "paladin": 240,
    "sniper": 160
  },
  "spells": {
    "fireball": {
      "per_raid": [
        1,
        1,
        2,
        2,
        2
      ]
    },
    "heal": {
      "per_raid": [
        1,
        1,
        1,
        2,
        2
      ]
    },
    "lightning": {
      "per_raid": [
        0,
        1,
        1,
        2,
        2
      ]
    },
    "freeze": {
      "per_raid": [
        0,
        0,
        1,
        1,
        2
      ]
    },
    "rage": {
      "per_raid": [
        0,
        0,
        0,
        1,
        2
      ]
    }
  },
  "siege": {
    "batteringram": {
      "per_raid": [
        1,
        1,
        1,
        2,
        2
      ],
      "energy": 4000
    },
    "catapult": {
      "per_raid": [
        0,
        1,
        1,
        1,
        2
      ],
      "energy": 6000
    }
  },
  "charge_cooldown": 400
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
    (attacker, defender, seed, sim_version, layout, deck, defenders, defender_gold, loot_available, revenge_of, seconds)
  values
    (p_attacker, p_defender, floor(random() * 2147483647)::integer, (v_rules->>'version')::integer,
     coalesce(v_layout, '[]'::jsonb), v_deck, v_defenders, v_gold,
     v_vault + floor(v_mines * (v_rules->>'mine_loot_percent')::numeric / 100)::integer, p_revenge_of,
     public.game__raid_seconds(coalesce(v_layout, '[]'::jsonb), v_rules))
  returning * into v_row;

  if p_revenge_of is not null then
    update public.game_attacks set revenge_attack = v_row.id where id = p_revenge_of;
  end if;

  return jsonb_build_object('attack', to_jsonb(v_row), 'rules', v_rules,
    'tickets', (public.game__tickets(p_attacker)->>'tickets')::integer);
end;
$$;

-- --------------------------------------------------------------------
-- 4. The attacker's tools: the town hall it raids with, kept on the raid
-- --------------------------------------------------------------------
-- tools: { th } the attacker's town hall when the raid started. Its spells
-- and siege (how many a raid, BALANCE.spells / .siege, mirrored in the rules
-- row) are counted against it when the raid finishes.
alter table public.game_attacks add column if not exists tools jsonb;

create or replace function public.game__attack_tools()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if new.tools is null then
    new.tools := jsonb_build_object('th', public.game__town_hall(new.attacker));
  end if;
  return new;
end;
$$;
revoke all on function public.game__attack_tools() from public, anon, authenticated;
drop trigger if exists game_attacks_tools on public.game_attacks;
create trigger game_attacks_tools before insert on public.game_attacks
  for each row execute function public.game__attack_tools();

-- --------------------------------------------------------------------
-- 5a. The record's checks, shared by rival raids and Wild lands raids
-- --------------------------------------------------------------------
-- Replays a raid's record against its rules, snapshot (layout), deck, the
-- attacker's town hall and the raid's length, and raises if anything in it
-- couldn't have happened: a card that wasn't in hand or wasn't paid for, a
-- drop off the field or too close to a building, a special before it was
-- charged or again before it recharged, more spells or siege than the town
-- hall brings, Charge! too soon, anything out of order or past the end.
create or replace function public.game__check_record(r jsonb, p_layout jsonb, p_deck jsonb, p_th integer, p_seconds integer, p_deploys jsonb, p_ticks integer)
returns void
language plpgsql stable set search_path = public, pg_temp
as $$
declare
  v_energy bigint;
  v_max bigint;
  v_regen bigint;
  v_boost bigint;
  v_boost_from integer;
  v_hand integer;
  v_last integer := 0;
  v_max_ticks integer;
  v_queue text[];
  v_pos integer;
  v_cost bigint;
  v_card text;
  v_kind text;
  v_tick integer;
  v_x numeric;
  v_y numeric;
  v_m numeric;
  v_p numeric;
  v_f numeric;
  v_nd numeric;
  v_th integer;
  v_played jsonb := '{}'::jsonb;
  v_uses jsonb := '{}'::jsonb;      -- card -> tick its special was last used
  v_spent jsonb := '{}'::jsonb;     -- spell / siege key -> how many so far
  v_charge integer := null;
  v_any boolean := false;           -- a troop has landed
  v_allowed integer;
  d jsonb;
begin
  -- Replay the energy, the hand, the specials and the tools, entry by entry.
  v_energy := (r->>'energy_start')::bigint;
  v_max := (r->>'energy_max')::bigint;
  v_regen := (r->>'energy_regen_per_tick')::bigint;
  v_boost := coalesce((r->>'energy_boost_regen_per_tick')::bigint, v_regen);
  v_boost_from := (r->>'ticks_per_second')::integer * greatest(0, p_seconds - (r->>'last_minute')::integer);
  v_hand := (r->>'hand_size')::integer;
  v_max_ticks := (r->>'ticks_per_second')::integer * p_seconds;
  v_m := (r->>'margin')::numeric;
  v_p := (r->>'plot')::numeric;
  v_f := v_p + 2 * v_m;
  v_nd := coalesce((r->>'no_drop')::numeric, 0);
  v_th := greatest(1, least(5, coalesce(p_th, 1)));
  v_queue := array(select e->>'key' from jsonb_array_elements(p_deck) with ordinality as x(e, ord) order by ord);

  if jsonb_typeof(p_deploys) <> 'array' or jsonb_array_length(p_deploys) > 800 then
    raise exception 'That raid''s record isn''t readable.';
  end if;
  for d in select value from jsonb_array_elements(p_deploys) loop
    v_card := d->>'card';
    v_tick := (d->>'tick')::integer;
    if v_tick is null or v_tick < v_last or v_tick > v_max_ticks or v_card is null then
      raise exception 'That raid''s record is out of order.';
    end if;
    -- energy from the last entry to this one: the normal rate, then the last minute's
    v_energy := least(v_max, v_energy
      + v_regen * (least(v_tick, v_boost_from) - least(v_last, v_boost_from))::bigint
      + v_boost * (greatest(v_tick, v_boost_from) - greatest(v_last, v_boost_from))::bigint);
    v_last := v_tick;

    -- Charge!: once every charge_cooldown, with troops on the field.
    if v_card = 'charge' then
      if not v_any then
        raise exception 'That raid charged before any troops were down.';
      end if;
      if v_charge is not null and v_tick - v_charge < (r->>'charge_cooldown')::integer then
        raise exception 'That raid charged again too soon.';
      end if;
      v_charge := v_tick;
      continue;
    end if;

    -- A hero's special: after its first drop and its charge, then its cooldown.
    if coalesce((d->>'ability')::boolean, false) then
      if (r->'charge'->>v_card) is null then
        raise exception 'That hero has no special.';
      end if;
      if not (v_played ? v_card) then
        raise exception 'That raid used a special before its hero was on the field.';
      end if;
      if v_uses ? v_card then
        if v_tick < (v_uses->>v_card)::integer + (r->'cooldown'->>v_card)::integer then
          raise exception 'That raid used a special again before it had recharged.';
        end if;
      elsif v_tick < (v_played->>v_card)::integer + (r->'charge'->>v_card)::integer then
        raise exception 'That raid used a special before it had charged.';
      end if;
      v_uses := v_uses || jsonb_build_object(v_card, v_tick);
      continue;
    end if;

    v_x := (d->>'x')::numeric;
    v_y := (d->>'y')::numeric;
    if v_x is null or v_y is null then
      raise exception 'That raid''s record is out of order.';
    end if;
    if not (v_x between 0 and v_f and v_y between 0 and v_f) then
      raise exception 'That raid used something off the field.';
    end if;

    -- A spell: no energy; at most what this town hall casts a raid.
    if v_card like 'spell:%' then
      v_kind := substr(v_card, 7);
      if (r->'spells'->v_kind) is null then
        raise exception 'That raid cast a spell that doesn''t exist.';
      end if;
      v_allowed := coalesce((r->'spells'->v_kind->'per_raid'->>(v_th - 1))::integer, 0);
      if coalesce((v_spent->>v_card)::integer, 0) + 1 > v_allowed then
        raise exception 'That raid cast more spells than its town hall allows.';
      end if;
      v_spent := v_spent || jsonb_build_object(v_card, coalesce((v_spent->>v_card)::integer, 0) + 1);
      continue;
    end if;

    -- A siege machine: energy, this town hall's allowance; or a card from the hand.
    if v_card like 'siege:%' then
      v_kind := substr(v_card, 7);
      if (r->'siege'->v_kind) is null then
        raise exception 'That raid brought a machine that doesn''t exist.';
      end if;
      v_allowed := coalesce((r->'siege'->v_kind->'per_raid'->>(v_th - 1))::integer, 0);
      if coalesce((v_spent->>v_card)::integer, 0) + 1 > v_allowed then
        raise exception 'That raid brought more siege than its town hall allows.';
      end if;
      v_spent := v_spent || jsonb_build_object(v_card, coalesce((v_spent->>v_card)::integer, 0) + 1);
      v_cost := (r->'siege'->v_kind->>'energy')::bigint;
    else
      v_pos := array_position(v_queue, v_card);
      if v_pos is null or v_pos > v_hand then
        raise exception 'That raid played a card that wasn''t in hand.';
      end if;
      v_cost := (r->'energy'->>v_card)::bigint;
      v_queue := v_queue[1:v_pos - 1] || v_queue[v_pos + 1:] || v_card;
      if not v_played ? v_card then
        v_played := v_played || jsonb_build_object(v_card, v_tick);
      end if;
    end if;
    if v_cost is null or v_energy < v_cost then
      raise exception 'That raid spent energy it didn''t have.';
    end if;
    v_energy := v_energy - v_cost;
    v_any := true;
    -- Clear of every building the raider could see.
    if exists (
      select 1 from jsonb_array_elements(p_layout) e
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

end;
$$;
revoke all on function public.game__check_record(jsonb, jsonb, jsonb, integer, integer, jsonb, integer) from public, anon, authenticated;

-- --------------------------------------------------------------------
-- 5. Finishing a raid: the record now has spells, siege and Charge!
-- --------------------------------------------------------------------
-- As in 2026-12-kindlekeep-defenders.sql, plus: the raid lasts its own
-- length (game_attacks.seconds) and energy refills faster in its last
-- `last_minute` seconds; specials recharge (a cooldown after each use);
-- 'spell:<key>' entries (no energy, at most the town hall's per_raid, on the
-- field), 'siege:<key>' entries (energy, the town hall's per_raid, clear of
-- the keep like a card) and 'charge' entries (once every charge_cooldown).
-- Loot, the floor, trophies and the shield are exactly as before.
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
  v_boost bigint;
  v_boost_from integer;
  v_hand integer;
  v_seconds integer;
  v_last integer := 0;
  v_max_ticks integer;
  v_queue text[];
  v_pos integer;
  v_cost bigint;
  v_card text;
  v_kind text;
  v_tick integer;
  v_x numeric;
  v_y numeric;
  v_m numeric;
  v_p numeric;
  v_f numeric;
  v_nd numeric;
  v_th integer;
  v_played jsonb := '{}'::jsonb;
  v_uses jsonb := '{}'::jsonb;      -- card -> tick its special was last used
  v_spent jsonb := '{}'::jsonb;     -- spell / siege key -> how many so far
  v_charge integer := null;
  v_any boolean := false;           -- a troop has landed
  d jsonb;
  v_ids text[];
  v_fallen text[];
  v_countable integer;
  v_down integer;
  v_destruction integer;
  v_thdown boolean;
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
  v_allowed integer;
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

  -- Replay the energy, the hand, the specials and the tools, entry by entry (game__check_record).
  v_seconds := coalesce(a.seconds, public.game__raid_seconds(a.layout, r));
  perform public.game__check_record(r, a.layout, a.deck, (a.tools->>'th')::integer, v_seconds, p_deploys, p_ticks);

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
    into v_countable, v_down, v_thdown
  from jsonb_array_elements(a.layout) e;
  v_destruction := case when v_countable = 0 then 0 else floor(100.0 * v_down / v_countable)::integer end;
  v_stars := (v_destruction >= coalesce((r->>'star_percent')::integer, 50))::integer + v_thdown::integer + (v_destruction = 100)::integer;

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
         town_hall_destroyed = v_thdown,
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

revoke execute on function public.game_attack_finish(uuid, uuid, jsonb, jsonb, integer, jsonb) from public, anon;
grant execute on function public.game_attack_finish(uuid, uuid, jsonb, jsonb, integer, jsonb) to authenticated;

-- --------------------------------------------------------------------
-- Who may call what
-- --------------------------------------------------------------------
revoke execute on function public.game__tickets(uuid) from public, anon, authenticated;
revoke execute on function public.game_raid_tickets(uuid) from public, anon;
grant execute on function public.game_raid_tickets(uuid) to authenticated;
revoke execute on function public.game_attack_start(uuid, uuid, jsonb, uuid) from public, anon;
grant execute on function public.game_attack_start(uuid, uuid, jsonb, uuid) to authenticated;
