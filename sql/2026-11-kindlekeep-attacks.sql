-- ====================================================================
-- 2026-11 — Kindlekeep, round 2: attacks
-- Run this whole file once in the Supabase SQL editor, after
-- 2026-11-kindlekeep.sql. Safe to run again.
--
-- AFTER RE-RUNNING THIS FILE, RE-RUN 2026-12-kindlekeep-rivalry.sql: it
-- replaces some of the functions below with newer versions (revenge,
-- shields, trophies), and this file would put the old ones back.
--
-- A raid has two calls, both security definer like the rest of the game:
--   game_attack_start   checks the limits, snapshots the defender's base and
--                       picks the seed. The client then plays the battle.
--   game_attack_finish  re-checks the record the client sends back (every
--                       card was in hand, every drop was affordable and in
--                       the drop band), works out stars, % and loot itself
--                       from which buildings fell, and moves the gold.
-- The battle itself runs in the browser (js/keep-sim.js), deterministically
-- from the seed, the snapshot and the drops, which is what makes replays
-- exact. Postgres can't re-run it, so the server checks everything it can
-- without doing so, and caps what a raid can take.
-- ====================================================================


-- The numbers the server checks. They mirror BALANCE in js/keep-balance.js
-- (energy in thousandths, so both sides add whole numbers). A raid refuses
-- to start if the app's numbers differ, so change both together.
create table if not exists public.game_battle_rules (
  id          integer primary key default 1 check (id = 1),
  rules       jsonb not null,
  updated_at  timestamptz not null default now()
);

insert into public.game_battle_rules (id, rules) values (1, '{
  "version": 1,
  "ticks_per_second": 20,
  "battle_seconds": 150,
  "energy_start": 5000,
  "energy_max": 10000,
  "energy_regen_per_tick": 17,
  "hand_size": 4,
  "deck_max": 8,
  "plot": 20,
  "margin": 3,
  "attacks_per_day": 3,
  "attack_minutes": 10,
  "vault_loot_percent": 20,
  "mine_loot_percent": 50,
  "defender_floor": 200,
  "energy": {
    "knight": 3000, "archer": 3000, "scout": 2000, "rogue": 3000, "bomber": 4000,
    "healer": 4000, "giant": 5000, "wizard": 5000, "ram": 5000, "golem": 8000
  }
}'::jsonb)
on conflict (id) do update set rules = excluded.rules, updated_at = now();


-- One row per raid.
--   layout       the defender's base when the raid began (what was attacked)
--   deck         the attacker's cards, in cycle order, with their levels
--   deploys      every drop: { card, x, y, tick }, in field tiles
--   destroyed    the ids of the buildings that fell
--   ticks        how long it lasted, so a replay stops where the raid did
--                (a retreat leaves no other trace in the record)
--   status       active while being played; abandoned if never finished
--                (it still counts toward the day's raids)
-- trophies_delta, revenge_of and defender_seen_at are for round 3 (and the
-- defence log's red dot).
create table if not exists public.game_attacks (
  id                   uuid primary key default gen_random_uuid(),
  attacker             uuid not null references public.profiles(id) on delete cascade,
  defender             uuid not null references public.profiles(id) on delete cascade,
  status               text not null default 'active' check (status in ('active', 'finished', 'abandoned')),
  seed                 integer not null,
  sim_version          integer not null,
  layout               jsonb not null,
  deck                 jsonb not null,
  deploys              jsonb not null default '[]'::jsonb,
  destroyed            jsonb not null default '[]'::jsonb,
  ticks                integer not null default 0,
  stars                integer not null default 0 check (stars between 0 and 3),
  destruction          integer not null default 0 check (destruction between 0 and 100),
  town_hall_destroyed  boolean not null default false,
  defender_gold        integer not null,
  loot_available       integer not null,
  gold_stolen          integer not null default 0,
  vault_stolen         integer not null default 0,
  mine_stolen          integer not null default 0,
  trophies_delta       integer not null default 0,
  revenge_of           uuid references public.game_attacks(id) on delete set null,
  defender_seen_at     timestamptz,
  created_at           timestamptz not null default now(),
  finished_at          timestamptz,
  constraint game_attacks_not_self check (attacker <> defender)
);

alter table public.game_attacks add column if not exists ticks integer not null default 0;

create index if not exists idx_game_attacks_defender on public.game_attacks (defender, created_at desc);
create index if not exists idx_game_attacks_attacker on public.game_attacks (attacker, created_at desc);
create index if not exists idx_game_attacks_active on public.game_attacks (defender) where status = 'active';

alter table public.game_battle_rules enable row level security;
alter table public.game_attacks enable row level security;
drop policy if exists game_battle_rules_read on public.game_battle_rules;
create policy game_battle_rules_read on public.game_battle_rules for select to authenticated using (true);
drop policy if exists game_attacks_read on public.game_attacks;
create policy game_attacks_read on public.game_attacks for select to authenticated using (true);


-- Gold waiting in a mine right now (same sum as game_collect).
create or replace function public.game__mine_stock(p_building uuid)
returns integer
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(least(l.capacity,
           floor(l.gold_per_hour * extract(epoch from (now() - b.collected_at)) / 3600.0)::integer), 0)
  from public.game_buildings b
  join public.game_building_levels l on l.type = b.type and l.level = b.level
  where b.id = p_building and b.type = 'goldmine' and b.level >= 1;
$$;


-- Starts a raid. p_deck is the attacker's cards in cycle order: distinct,
-- 1 to deck_max, all owned. Returns { attack, rules }.
create or replace function public.game_attack_start(p_attacker uuid, p_defender uuid, p_deck jsonb)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_rules jsonb;
  v_name text;
  v_gold integer;
  v_tz text;
  v_count integer;
  v_keys text[];
  v_deck jsonb;
  v_layout jsonb;
  v_mines integer;
  v_vault integer;
  v_row public.game_attacks%rowtype;
begin
  if p_attacker = p_defender then
    raise exception 'You can''t raid your own keep.';
  end if;
  select rules into v_rules from public.game_battle_rules where id = 1;
  select name into v_name from public.profiles where id = p_defender;
  perform public.game__ensure(p_attacker, null);

  -- One raid at a time per defender: lock their wallet row for the check.
  select gold into v_gold from public.game_profiles where profile_id = p_defender for update;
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

  select timezone into v_tz from public.game_profiles where profile_id = p_attacker;
  select count(*) into v_count from public.game_attacks
   where attacker = p_attacker
     and (created_at at time zone v_tz)::date = public.game__today(p_attacker);
  if v_count >= (v_rules->>'attacks_per_day')::integer then
    raise exception 'That''s all % raids for today. More tomorrow.', (v_rules->>'attacks_per_day');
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
  v_vault := least(floor(v_gold * (v_rules->>'vault_loot_percent')::numeric / 100)::integer,
                   greatest(v_gold - (v_rules->>'defender_floor')::integer, 0));

  insert into public.game_attacks
    (attacker, defender, seed, sim_version, layout, deck, defender_gold, loot_available)
  values
    (p_attacker, p_defender, floor(random() * 2147483647)::integer, (v_rules->>'version')::integer,
     coalesce(v_layout, '[]'::jsonb), v_deck, v_gold,
     v_vault + floor(v_mines * (v_rules->>'mine_loot_percent')::numeric / 100)::integer)
  returning * into v_row;

  return jsonb_build_object('attack', to_jsonb(v_row), 'rules', v_rules);
end;
$$;


-- Ends a raid with its record. Checks the record, computes the result,
-- moves the gold. Returns { attack, wallet }, or { abandoned: true } when
-- the raid ran out of time before it was sent. p_ticks is how long the
-- battle lasted.
drop function if exists public.game_attack_finish(uuid, uuid, jsonb, jsonb);
create or replace function public.game_attack_finish(p_attacker uuid, p_attack uuid, p_deploys jsonb, p_destroyed jsonb, p_ticks integer)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  a public.game_attacks%rowtype;
  r jsonb;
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
begin
  select * into a from public.game_attacks where id = p_attack and attacker = p_attacker for update;
  if a.id is null then
    raise exception 'That raid doesn''t exist.';
  end if;
  if a.status <> 'active' then
    raise exception 'That raid is already over.';
  end if;
  select rules into r from public.game_battle_rules where id = 1;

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
  -- destruction, never taking them below the floor; plus half of what was
  -- waiting in each mine that fell (as much as is still in it).
  select gold into v_gold from public.game_profiles where profile_id = a.defender for update;
  v_vault := floor(a.defender_gold * (r->>'vault_loot_percent')::numeric / 100 * v_destruction / 100)::integer;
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
         finished_at = now()
   where id = a.id
  returning * into a;

  return jsonb_build_object('attack', to_jsonb(a), 'wallet', public.game__wallet(p_attacker));
end;
$$;


-- The defence log's red dot goes once the defender has looked.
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
  return v_n;
end;
$$;


revoke execute on function
  public.game__mine_stock(uuid),
  public.game_attack_start(uuid, uuid, jsonb),
  public.game_attack_finish(uuid, uuid, jsonb, jsonb, integer),
  public.game_mark_defenses_seen(uuid)
from public, anon, authenticated;

grant execute on function
  public.game_attack_start(uuid, uuid, jsonb),
  public.game_attack_finish(uuid, uuid, jsonb, jsonb, integer),
  public.game_mark_defenses_seen(uuid)
to authenticated;
