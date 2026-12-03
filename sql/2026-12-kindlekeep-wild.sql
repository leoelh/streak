-- Kindlekeep: Wild lands, computer villages to raid as often as you like.
--
-- Run this in the Supabase SQL editor AFTER sql/2026-12-kindlekeep-raids.sql
-- (it uses game__check_record and game__raid_seconds from there). Safe to
-- re-run. If the raids file is ever re-run, this one needn't be.
--
-- Six villages per profile: a Bandit camp, a Skeleton outpost, a Raider
-- fort, a Bone keep and a Dark citadel, each beaten a rank at a time
-- (Bandit camp II, III…), and a Warlord's stronghold that changes every week.
-- Each camp is laid out by the app from a seed (js/keep-wild.js); this file
-- decides everything that matters:
--   - each village's power (the attacker's town hall and trophies, the tier,
--     its rank) and seed: game__wild_village;
--   - that the camp a raid is fought on is that village: the right number of
--     each building for its power, at the right level and size, inside the
--     plot, nothing overlapping, guards at real guard posts (game_wild_start);
--   - the record, with the same checks as a rival raid (game__check_record);
--   - what it pays (game_wild_finish): hero XP and cards every time, gold up
--     to goldPerDay a day across Wild lands, gems for beating a village.
--     No trophies, no shields, no raid tickets.
--
-- Every table here is read-only to the app (one `for select` policy); only
-- these security definer functions write.

-- --------------------------------------------------------------------
-- 1. The rules: exactly wildRules() (BALANCE.wild in js/keep-balance.js)
-- --------------------------------------------------------------------
create table if not exists public.game_wild_rules (
  id integer primary key check (id = 1),
  rules jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.game_wild_rules enable row level security;
drop policy if exists "wild rules readable" on public.game_wild_rules;
create policy "wild rules readable" on public.game_wild_rules for select to authenticated using (true);

-- rules:begin
insert into public.game_wild_rules (id, rules) values (1, '{
  "version": 1,
  "goldPerDay": 1000,
  "power": {
    "perTownHall": 4,
    "trophiesPerPoint": 250,
    "perRank": 2,
    "min": 1
  },
  "levelEvery": 5,
  "wallsMax": 200,
  "beatStars": 1,
  "tiers": [
    {
      "key": "bandit",
      "name": "Bandit camp",
      "difficulty": "Easy",
      "offset": -6,
      "levelBonus": 0,
      "style": "camp",
      "rebuildMinutes": 20,
      "counts": {
        "archer": [
          1,
          1,
          3
        ],
        "cannon": [
          0,
          1,
          2
        ],
        "guardpost": [
          1,
          0,
          2
        ],
        "goldmine": [
          1,
          1,
          2
        ],
        "vault": [
          0,
          1,
          1
        ],
        "house": [
          2,
          1,
          4
        ],
        "trap": [
          0,
          1,
          2
        ]
      },
      "walls": [
        6,
        4,
        22
      ],
      "guardsPerPost": [
        1,
        1,
        3
      ],
      "guards": {
        "spearman": 3,
        "archerguard": 1
      },
      "pay": {
        "gold": [
          30,
          3
        ],
        "gems": 0,
        "xp": [
          6,
          3
        ],
        "cards": [
          1,
          1,
          2,
          2
        ]
      }
    },
    {
      "key": "skeleton",
      "name": "Skeleton outpost",
      "difficulty": "Fair",
      "offset": -3,
      "levelBonus": 0,
      "style": "ring",
      "rebuildMinutes": 30,
      "counts": {
        "archer": [
          1,
          2,
          4
        ],
        "cannon": [
          0,
          2,
          3
        ],
        "watchtower": [
          0,
          1,
          2
        ],
        "guardpost": [
          1,
          0,
          2
        ],
        "tarpit": [
          0,
          1,
          1
        ],
        "goldmine": [
          1,
          1,
          2
        ],
        "vault": [
          1,
          0,
          1
        ],
        "house": [
          1,
          1,
          3
        ],
        "trap": [
          1,
          1,
          4
        ]
      },
      "walls": [
        0,
        0,
        0
      ],
      "guardsPerPost": [
        1,
        1,
        4
      ],
      "guards": {
        "spearman": 2,
        "archerguard": 1
      },
      "pay": {
        "gold": [
          45,
          4
        ],
        "gems": 1,
        "xp": [
          8,
          4
        ],
        "cards": [
          1,
          2,
          2,
          3
        ]
      }
    },
    {
      "key": "raider",
      "name": "Raider fort",
      "difficulty": "Tough",
      "offset": 0,
      "levelBonus": 0,
      "style": "fort",
      "rebuildMinutes": 45,
      "counts": {
        "archer": [
          1,
          2,
          5
        ],
        "cannon": [
          1,
          1,
          4
        ],
        "watchtower": [
          0,
          1,
          2
        ],
        "crossbow": [
          0,
          1,
          2
        ],
        "magetower": [
          0,
          1,
          1
        ],
        "guardpost": [
          1,
          0,
          3
        ],
        "tarpit": [
          0,
          1,
          2
        ],
        "goldmine": [
          1,
          1,
          2
        ],
        "vault": [
          1,
          1,
          2
        ],
        "house": [
          1,
          1,
          3
        ],
        "trap": [
          1,
          2,
          5
        ],
        "bombtrap": [
          0,
          1,
          2
        ]
      },
      "walls": [
        0,
        0,
        0
      ],
      "guardsPerPost": [
        2,
        1,
        5
      ],
      "guards": {
        "spearman": 2,
        "archerguard": 1,
        "knightguard": 1
      },
      "pay": {
        "gold": [
          60,
          5
        ],
        "gems": 1,
        "xp": [
          10,
          5
        ],
        "cards": [
          1,
          2,
          3,
          4
        ]
      }
    },
    {
      "key": "bone",
      "name": "Bone keep",
      "difficulty": "Hard",
      "offset": 2,
      "levelBonus": 0,
      "style": "keep",
      "rebuildMinutes": 60,
      "counts": {
        "archer": [
          2,
          2,
          6
        ],
        "cannon": [
          1,
          2,
          5
        ],
        "watchtower": [
          0,
          1,
          3
        ],
        "crossbow": [
          0,
          1,
          2
        ],
        "magetower": [
          0,
          1,
          2
        ],
        "guardpost": [
          1,
          1,
          3
        ],
        "tarpit": [
          0,
          1,
          2
        ],
        "goldmine": [
          1,
          1,
          3
        ],
        "vault": [
          1,
          1,
          2
        ],
        "house": [
          1,
          1,
          3
        ],
        "trap": [
          2,
          2,
          6
        ],
        "bombtrap": [
          0,
          1,
          3
        ]
      },
      "walls": [
        0,
        0,
        0
      ],
      "guardsPerPost": [
        2,
        1,
        6
      ],
      "guards": {
        "spearman": 1,
        "archerguard": 1,
        "knightguard": 1
      },
      "pay": {
        "gold": [
          80,
          6
        ],
        "gems": 2,
        "xp": [
          14,
          6
        ],
        "cards": [
          2,
          3,
          4,
          5
        ]
      }
    },
    {
      "key": "citadel",
      "name": "Dark citadel",
      "difficulty": "Very hard",
      "offset": 5,
      "levelBonus": 0,
      "style": "citadel",
      "rebuildMinutes": 90,
      "counts": {
        "archer": [
          2,
          2,
          7
        ],
        "cannon": [
          2,
          2,
          6
        ],
        "watchtower": [
          1,
          1,
          3
        ],
        "crossbow": [
          0,
          1,
          3
        ],
        "magetower": [
          0,
          1,
          3
        ],
        "guardpost": [
          1,
          1,
          4
        ],
        "tarpit": [
          1,
          1,
          3
        ],
        "goldmine": [
          2,
          1,
          3
        ],
        "vault": [
          2,
          1,
          3
        ],
        "house": [
          1,
          1,
          5
        ],
        "trap": [
          3,
          2,
          8
        ],
        "bombtrap": [
          1,
          1,
          4
        ]
      },
      "walls": [
        0,
        0,
        0
      ],
      "guardsPerPost": [
        3,
        1,
        7
      ],
      "guards": {
        "spearman": 1,
        "archerguard": 1,
        "knightguard": 2
      },
      "pay": {
        "gold": [
          100,
          8
        ],
        "gems": 3,
        "xp": [
          18,
          8
        ],
        "cards": [
          2,
          4,
          5,
          6
        ]
      }
    }
  ],
  "warlord": {
    "key": "warlord",
    "difficulty": "Brutal",
    "offset": 10,
    "levelBonus": 1,
    "style": "citadel",
    "counts": {
      "archer": [
        3,
        2,
        8
      ],
      "cannon": [
        2,
        2,
        7
      ],
      "watchtower": [
        1,
        1,
        3
      ],
      "crossbow": [
        1,
        1,
        4
      ],
      "magetower": [
        1,
        1,
        3
      ],
      "guardpost": [
        2,
        1,
        4
      ],
      "tarpit": [
        1,
        1,
        3
      ],
      "goldmine": [
        2,
        1,
        3
      ],
      "vault": [
        2,
        1,
        3
      ],
      "house": [
        1,
        1,
        6
      ],
      "trap": [
        4,
        2,
        9
      ],
      "bombtrap": [
        2,
        1,
        5
      ]
    },
    "walls": [
      0,
      0,
      0
    ],
    "guardsPerPost": [
      3,
      1,
      7
    ],
    "guards": {
      "archerguard": 1,
      "knightguard": 2
    },
    "pay": {
      "gold": [
        200,
        10
      ],
      "gems": 10,
      "xp": [
        30,
        15
      ],
      "cards": [
        4,
        6,
        8,
        10
      ]
    },
    "lords": [
      {
        "name": "Grimjaw’s stronghold",
        "boss": "stonegolem"
      },
      {
        "name": "Ashfang hold",
        "boss": "necromancer"
      },
      {
        "name": "The Hollow throne",
        "boss": "paladin"
      },
      {
        "name": "The Pale gate",
        "boss": "frostwitch"
      },
      {
        "name": "Ironmaw bastion",
        "boss": "golem"
      },
      {
        "name": "Gorrak’s war camp",
        "boss": "berserker"
      }
    ],
    "bossLevel": 5
  }
}'::jsonb)
on conflict (id) do update set rules = excluded.rules, updated_at = now();
-- rules:end

-- --------------------------------------------------------------------
-- 2. The villages and the raids
-- --------------------------------------------------------------------
create table if not exists public.game_wild_villages (
  profile_id uuid not null references public.profiles(id) on delete cascade,
  slot text not null check (slot in ('bandit', 'skeleton', 'raider', 'bone', 'citadel', 'warlord')),
  rank integer not null default 1 check (rank >= 1),   -- beaten rank - 1 times (the Warlord stays at 1)
  week date,                                           -- the Warlord: the week it was beaten
  rebuild_until timestamptz,                           -- beaten: nobody can raid it before then
  beaten integer not null default 0,
  best_stars integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (profile_id, slot)
);
alter table public.game_wild_villages enable row level security;
drop policy if exists "wild villages readable" on public.game_wild_villages;
create policy "wild villages readable" on public.game_wild_villages for select to authenticated using (true);

create table if not exists public.game_wild_raids (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  slot text not null,
  rank integer not null,
  power integer not null,
  village_seed integer not null,
  week date,
  day date not null,                 -- the profile's day it was started on (the gold cap's day)
  status text not null default 'active' check (status in ('active', 'finished', 'abandoned')),
  seed integer not null,             -- the battle's
  sim_version integer not null,
  seconds integer not null,
  layout jsonb, deck jsonb, defenders jsonb, tools jsonb,
  deploys jsonb, destroyed jsonb, fallen jsonb, ticks integer,
  stars integer, destruction integer, town_hall_destroyed boolean,
  gold integer not null default 0, gems integer not null default 0, xp integer not null default 0,
  cards jsonb, capped boolean not null default false, beaten boolean not null default false,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists idx_game_wild_raids_profile on public.game_wild_raids (profile_id, created_at desc);
create index if not exists idx_game_wild_raids_day on public.game_wild_raids (profile_id, day) where status = 'finished';
alter table public.game_wild_raids enable row level security;
drop policy if exists "wild raids readable" on public.game_wild_raids;
create policy "wild raids readable" on public.game_wild_raids for select to authenticated using (true);

-- The bell's line for beating a village (no constraint on type, but say so)
comment on table public.game_wild_raids is 'Kindlekeep Wild lands raids; written only by game_wild_start / game_wild_finish.';

-- --------------------------------------------------------------------
-- 3. The helpers: exactly js/keep-wild.js
-- --------------------------------------------------------------------
create or replace function public.game__wild_rules()
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$ select rules from public.game_wild_rules where id = 1; $$;

-- A slot's tier (or the Warlord's rules).
create or replace function public.game__wild_tier(p_rules jsonb, p_slot text)
returns jsonb
language sql immutable
as $$
  select case when p_slot = 'warlord' then p_rules->'warlord'
    else (select t from jsonb_array_elements(p_rules->'tiers') t where t->>'key' = p_slot) end;
$$;

-- wildPower(): the attacker's town hall and trophies, the tier, the rank.
create or replace function public.game__wild_power(p_rules jsonb, p_th integer, p_trophies integer, p_slot text, p_rank integer)
returns integer
language sql immutable
as $$
  select greatest((p_rules->'power'->>'min')::integer,
    (p_rules->'power'->>'perTownHall')::integer * p_th
    + floor(greatest(p_trophies, 0)::numeric / (p_rules->'power'->>'trophiesPerPoint')::integer)::integer
    + (public.game__wild_tier(p_rules, p_slot)->>'offset')::integer
    + (p_rules->'power'->>'perRank')::integer * (greatest(p_rank, 1) - 1));
$$;

-- wildSpec(): the level, how many of each building, walls for a camp, guards a post.
create or replace function public.game__wild_spec(p_rules jsonb, p_slot text, p_power integer)
returns jsonb
language sql immutable
as $$
  with t as (select public.game__wild_tier(p_rules, p_slot) as j),
  n as (
    select k.key as type,
           least((k.value->>2)::integer, (k.value->>0)::integer + ((k.value->>1)::integer * p_power) / 10) as n
    from t, jsonb_each(t.j->'counts') k
  )
  select jsonb_build_object(
    'level', greatest(1, least(5, p_power / (p_rules->>'levelEvery')::integer + (t.j->>'levelBonus')::integer)),
    'counts', coalesce((select jsonb_object_agg(type, n) from n where n > 0), '{}'::jsonb),
    'walls', case when t.j->>'style' = 'camp'
      then least((t.j->'walls'->>2)::integer, (t.j->'walls'->>0)::integer + ((t.j->'walls'->>1)::integer * p_power) / 10) end,
    'guards_per_post', least((t.j->'guardsPerPost'->>2)::integer, (t.j->'guardsPerPost'->>0)::integer + ((t.j->'guardsPerPost'->>1)::integer * p_power) / 10),
    'guards', t.j->'guards')
  from t;
$$;

-- The Monday a profile's week started on.
create or replace function public.game__wild_week(p_profile uuid)
returns date
language sql stable security definer set search_path = public, pg_temp
as $$ select public.game__week(public.game__today(p_profile)); $$;

-- warlordOf(): who holds the stronghold this week (round and round the lords).
create or replace function public.game__wild_lord(p_rules jsonb, p_week date)
returns jsonb
language sql immutable
as $$
  select p_rules->'warlord'->'lords'->(((((p_week - date '1970-01-01') / 7) % n) + n) % n)
  from (select jsonb_array_length(p_rules->'warlord'->'lords') as n) x;
$$;

-- A village as the profile sees it now: its rank, power, seed and whether it can be raided.
create or replace function public.game__wild_village(p_profile uuid, p_slot text, p_rules jsonb)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v public.game_wild_villages%rowtype;
  v_week date := public.game__wild_week(p_profile);
  v_th integer := public.game__town_hall(p_profile);
  v_trophies integer;
  v_rank integer;
  v_seed integer;
  v_done boolean;
begin
  select * into v from public.game_wild_villages where profile_id = p_profile and slot = p_slot;
  select coalesce(trophies, 0) into v_trophies from public.game_profiles where profile_id = p_profile;
  v_rank := coalesce(v.rank, 1);
  if p_slot = 'warlord' then
    v_rank := 1;
    -- the same stronghold for everyone this week
    v_seed := (hashtext('warlord:' || v_week::text)::bigint & 2147483647)::integer;
    v_done := v.week = v_week;
  else
    v_seed := (hashtext(p_profile::text || ':' || p_slot || ':' || v_rank)::bigint & 2147483647)::integer;
    v_done := false;
  end if;
  return jsonb_build_object(
    'slot', p_slot, 'rank', v_rank,
    'power', public.game__wild_power(p_rules, v_th, v_trophies, p_slot, v_rank),
    'seed', v_seed, 'week', v_week,
    'rebuild_until', case when v.rebuild_until > now() then v.rebuild_until end,
    'defeated', v_done,
    'beaten', coalesce(v.beaten, 0), 'best_stars', coalesce(v.best_stars, 0),
    'lord', case when p_slot = 'warlord' then public.game__wild_lord(p_rules, v_week) end);
end;
$$;

-- Gold from Wild lands so far on the profile's day.
create or replace function public.game__wild_gold_today(p_profile uuid, p_day date)
returns integer
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(sum(gold), 0)::integer from public.game_wild_raids
  where profile_id = p_profile and day = p_day and status = 'finished';
$$;

-- Each profile's best: the hardest village beaten (tier, then rank), Warlords defeated, wins.
create or replace function public.game__wild_board()
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(row order by (row->>'score')::integer desc), '[]'::jsonb) from (
    select jsonb_build_object(
      'profile_id', p.profile_id,
      'best_slot', b.slot, 'best_rank', b.rank,
      'score', coalesce(b.score, 0),
      'warlords', (select count(*) from public.game_wild_raids r where r.profile_id = p.profile_id and r.slot = 'warlord' and r.beaten),
      'wins', (select count(*) from public.game_wild_raids r where r.profile_id = p.profile_id and r.status = 'finished' and r.stars >= 1),
      'raids', (select count(*) from public.game_wild_raids r where r.profile_id = p.profile_id and r.status = 'finished')) as row
    from public.game_profiles p
    left join lateral (
      select v.slot, v.rank - 1 as rank,
             (array_position(array['bandit', 'skeleton', 'raider', 'bone', 'citadel'], v.slot) * 1000 + v.rank - 1) as score
      from public.game_wild_villages v
      where v.profile_id = p.profile_id and v.slot <> 'warlord' and v.beaten > 0
      order by 3 desc limit 1
    ) b on true
  ) x;
$$;

-- --------------------------------------------------------------------
-- 4. Opening the Wild lands map
-- --------------------------------------------------------------------
create or replace function public.game_wild_open(p_profile uuid)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  w jsonb := public.game__wild_rules();
  v_day date;
  v_slot text;
  v_list jsonb := '[]'::jsonb;
begin
  if w is null then
    raise exception 'Wild lands need one database step: run sql/2026-12-kindlekeep-wild.sql.';
  end if;
  perform public.game__ensure(p_profile, null);
  v_day := public.game__today(p_profile);
  -- raids left running too long are over
  update public.game_wild_raids set status = 'abandoned', finished_at = now()
   where profile_id = p_profile and status = 'active'
     and created_at < now() - make_interval(mins => (select (rules->>'attack_minutes')::integer from public.game_battle_rules where id = 1));
  foreach v_slot in array array['bandit', 'skeleton', 'raider', 'bone', 'citadel', 'warlord'] loop
    v_list := v_list || jsonb_build_array(public.game__wild_village(p_profile, v_slot, w));
  end loop;
  return jsonb_build_object(
    'version', (w->>'version')::integer,
    'villages', v_list,
    'today', jsonb_build_object('gold', public.game__wild_gold_today(p_profile, v_day), 'cap', (w->>'goldPerDay')::integer),
    'board', public.game__wild_board(),
    'recent', coalesce((select jsonb_agg(jsonb_build_object(
        'id', r.id, 'slot', r.slot, 'rank', r.rank, 'week', r.week, 'stars', r.stars, 'destruction', r.destruction,
        'gold', r.gold, 'gems', r.gems, 'xp', r.xp, 'cards', r.cards, 'beaten', r.beaten, 'capped', r.capped,
        'replay', r.layout is not null, 'sim_version', r.sim_version, 'finished_at', r.finished_at) order by r.created_at desc)
      from (select * from public.game_wild_raids where profile_id = p_profile and status = 'finished' order by created_at desc limit 12) r), '[]'::jsonb));
end;
$$;

-- --------------------------------------------------------------------
-- 5. Starting a raid on a village
-- --------------------------------------------------------------------
-- p_layout / p_defenders: the camp the app laid out for this village (from
-- the seed and power game_wild_open gave it). It must be exactly that
-- village's: the server rebuilds the village from its own numbers and checks
-- the camp against them, then keeps it as the raid's snapshot.
create or replace function public.game_wild_start(p_profile uuid, p_slot text, p_deck jsonb, p_layout jsonb, p_defenders jsonb)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  w jsonb := public.game__wild_rules();
  r jsonb;
  v jsonb;
  s jsonb;
  v_keys text[];
  v_deck jsonb;
  v_home text;
  e jsonb;
  v_type text;
  v_n integer;
  v_layout jsonb := '[]'::jsonb;
  v_defs jsonb := '[]'::jsonb;
  v_posts text[] := '{}';
  v_lord jsonb;
  v_row public.game_wild_raids%rowtype;
  v_plot integer;
begin
  if w is null then
    raise exception 'Wild lands need one database step: run sql/2026-12-kindlekeep-wild.sql.';
  end if;
  if p_slot is null or p_slot not in ('bandit', 'skeleton', 'raider', 'bone', 'citadel', 'warlord') then
    raise exception 'There''s no such village in the Wild lands.';
  end if;
  select rules into r from public.game_battle_rules where id = 1;
  v_plot := (r->>'plot')::integer;
  perform public.game__ensure(p_profile, null);
  perform 1 from public.game_profiles where profile_id = p_profile for update;

  v := public.game__wild_village(p_profile, p_slot, w);
  if (v->>'defeated')::boolean then
    raise exception 'You''ve beaten this week''s Warlord. A new one rises on Monday.';
  end if;
  if v->>'rebuild_until' is not null then
    raise exception 'That village is rebuilding. Try again in %.', public.game__span((v->>'rebuild_until')::timestamptz - now());
  end if;
  s := public.game__wild_spec(w, p_slot, (v->>'power')::integer);

  -- the deck: as for a rival raid
  if jsonb_typeof(p_deck) <> 'array' then
    raise exception 'Choose at least one hero for your army.';
  end if;
  v_keys := array(select jsonb_array_elements_text(p_deck));
  if cardinality(v_keys) < 1 or cardinality(v_keys) > (r->>'deck_max')::integer then
    raise exception 'An army has 1 to % heroes.', r->>'deck_max';
  end if;
  if (select count(distinct k) from unnest(v_keys) k) <> cardinality(v_keys) then
    raise exception 'Each hero can be in the army once.';
  end if;
  select home_hero into v_home from public.game_profiles where profile_id = p_profile;
  if v_home is not null and v_home = any(v_keys) then
    raise exception 'The hero guarding your keep can''t join a raid. Bring them back on the Heroes screen first.';
  end if;
  select jsonb_agg(jsonb_build_object('key', d.key, 'level', c.level) order by d.ord)
    into v_deck
  from unnest(v_keys) with ordinality as d(key, ord)
  join public.game_characters c on c.profile_id = p_profile and c.character = d.key;
  if v_deck is null or jsonb_array_length(v_deck) <> cardinality(v_keys) then
    raise exception 'Your army can only use heroes you''ve found.';
  end if;

  -- the camp: exactly this village's
  if jsonb_typeof(p_layout) <> 'array' or jsonb_array_length(p_layout) > 400 then
    raise exception 'That village didn''t come through. Scout it again.';
  end if;
  for e in select value from jsonb_array_elements(p_layout) loop
    v_type := e->>'type';
    if v_type is null or (e->>'id') is null or split_part(e->>'id', ':', 1) <> v_type or (e->>'id') !~ '^[a-z]+:[0-9]+$'
       or not exists (select 1 from public.game_building_types t
                       where t.type = v_type and t.width = (e->>'w')::integer and t.height = (e->>'h')::integer
                         and (e->>'level')::integer = least((s->>'level')::integer, t.max_level))
       or (e->>'x')::integer is distinct from (e->>'x')::numeric or (e->>'y')::integer is distinct from (e->>'y')::numeric
       or (e->>'x')::integer < 0 or (e->>'y')::integer < 0
       or (e->>'x')::integer + (e->>'w')::integer > v_plot or (e->>'y')::integer + (e->>'h')::integer > v_plot then
      raise exception 'That village has changed since you scouted it. Scout it again.';
    end if;
    if v_type not in ('townhall', 'wall') and not (s->'counts' ? v_type) then
      raise exception 'That village has changed since you scouted it. Scout it again.';
    end if;
    v_layout := v_layout || jsonb_build_array(jsonb_build_object(
      'id', e->>'id', 'type', v_type, 'level', (e->>'level')::integer, 'x', (e->>'x')::integer, 'y', (e->>'y')::integer,
      'w', (e->>'w')::integer, 'h', (e->>'h')::integer, 'stock', 0));
    if v_type = 'guardpost' then v_posts := v_posts || (e->>'id'); end if;
  end loop;
  if (select count(distinct x->>'id') from jsonb_array_elements(v_layout) x) <> jsonb_array_length(v_layout) then
    raise exception 'That village has changed since you scouted it. Scout it again.';
  end if;
  -- how many of each
  if (select count(*) from jsonb_array_elements(v_layout) x where x->>'type' = 'townhall') <> 1 then
    raise exception 'That village has changed since you scouted it. Scout it again.';
  end if;
  for v_type, v_n in select key, value::integer from jsonb_each_text(s->'counts') loop
    if (select count(*) from jsonb_array_elements(v_layout) x where x->>'type' = v_type) <> v_n then
      raise exception 'That village has changed since you scouted it. Scout it again.';
    end if;
  end loop;
  select count(*) into v_n from jsonb_array_elements(v_layout) x where x->>'type' = 'wall';
  if v_n > (w->>'wallsMax')::integer or (s->>'walls' is not null and v_n <> (s->>'walls')::integer) then
    raise exception 'That village has changed since you scouted it. Scout it again.';
  end if;
  -- nothing overlapping
  if exists (
    select 1 from jsonb_array_elements(v_layout) with ordinality a(e, i)
    join jsonb_array_elements(v_layout) with ordinality b(e, j) on a.i < b.j
    where (a.e->>'x')::integer < (b.e->>'x')::integer + (b.e->>'w')::integer and (b.e->>'x')::integer < (a.e->>'x')::integer + (a.e->>'w')::integer
      and (a.e->>'y')::integer < (b.e->>'y')::integer + (b.e->>'h')::integer and (b.e->>'y')::integer < (a.e->>'y')::integer + (a.e->>'h')::integer
  ) then
    raise exception 'That village has changed since you scouted it. Scout it again.';
  end if;

  -- the defenders: each post's guards, of the tier's kinds; the Warlord's boss
  if jsonb_typeof(p_defenders) <> 'array' then
    raise exception 'That village has changed since you scouted it. Scout it again.';
  end if;
  v_lord := case when p_slot = 'warlord' then v->'lord' end;
  for e in select value from jsonb_array_elements(p_defenders) loop
    if e->>'id' = 'hero' then
      if v_lord is null or e->>'hero' is distinct from v_lord->>'boss' or (e->>'level')::integer is distinct from (w->'warlord'->>'bossLevel')::integer then
        raise exception 'That village has changed since you scouted it. Scout it again.';
      end if;
      v_defs := v_defs || jsonb_build_array(jsonb_build_object('id', 'hero', 'hero', e->>'hero', 'level', (e->>'level')::integer));
    else
      if (e->>'id') !~ '^guard:[0-9]+$' or not (s->'guards' ? (e->>'kind')) or not ((e->>'post') = any(v_posts)) then
        raise exception 'That village has changed since you scouted it. Scout it again.';
      end if;
      v_defs := v_defs || jsonb_build_array(jsonb_build_object('id', e->>'id', 'kind', e->>'kind', 'post', e->>'post'));
    end if;
  end loop;
  if (select count(*) from jsonb_array_elements(v_defs) x where x->>'id' <> 'hero') <> cardinality(v_posts) * (s->>'guards_per_post')::integer
     or (v_lord is not null and not exists (select 1 from jsonb_array_elements(v_defs) x where x->>'id' = 'hero'))
     or (select count(distinct x->>'id') from jsonb_array_elements(v_defs) x) <> jsonb_array_length(v_defs) then
    raise exception 'That village has changed since you scouted it. Scout it again.';
  end if;

  -- one raid at a time: an unfinished one is over
  update public.game_wild_raids set status = 'abandoned', finished_at = now()
   where profile_id = p_profile and status = 'active';

  insert into public.game_wild_raids
    (profile_id, slot, rank, power, village_seed, week, day, seed, sim_version, seconds, layout, deck, defenders, tools)
  values
    (p_profile, p_slot, (v->>'rank')::integer, (v->>'power')::integer, (v->>'seed')::integer,
     case when p_slot = 'warlord' then (v->>'week')::date end, public.game__today(p_profile),
     floor(random() * 2147483647)::integer, (r->>'version')::integer,
     public.game__raid_seconds(v_layout, r), v_layout, v_deck, v_defs,
     jsonb_build_object('th', public.game__town_hall(p_profile)))
  returning * into v_row;

  return jsonb_build_object('raid', to_jsonb(v_row), 'village', v, 'rules', r);
end;
$$;

-- --------------------------------------------------------------------
-- 6. Finishing a raid: the record checked, then the pay
-- --------------------------------------------------------------------
create or replace function public.game_wild_finish(p_profile uuid, p_raid uuid, p_deploys jsonb, p_destroyed jsonb, p_ticks integer, p_fallen jsonb default '[]'::jsonb)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  w jsonb := public.game__wild_rules();
  a public.game_wild_raids%rowtype;
  r jsonb;
  t jsonb;
  pay jsonb;
  vill public.game_wild_villages%rowtype;
  v_ids text[];
  v_fallen text[];
  v_countable integer;
  v_down integer;
  v_destruction integer;
  v_thdown boolean;
  v_stars integer;
  v_full integer;
  v_gold integer;
  v_paid integer := 0;
  v_today integer;
  v_cap integer;
  v_gems integer := 0;
  v_xp integer := 0;
  v_cards jsonb := null;
  v_hero text;
  v_n integer;
  v_beaten boolean := false;
  v_fought boolean;
  v_best_before integer;
  v_best_after integer;
  v_other uuid;
begin
  select * into a from public.game_wild_raids where id = p_raid and profile_id = p_profile for update;
  if a.id is null then
    raise exception 'That raid doesn''t exist.';
  end if;
  if a.status <> 'active' then
    raise exception 'That raid is already over.';
  end if;
  select rules into r from public.game_battle_rules where id = 1;
  if a.created_at < now() - make_interval(mins => (r->>'attack_minutes')::integer) then
    update public.game_wild_raids set status = 'abandoned', finished_at = now() where id = a.id;
    return jsonb_build_object('abandoned', true);
  end if;

  -- the record: exactly a rival raid's checks
  perform public.game__check_record(r, a.layout, a.deck, (a.tools->>'th')::integer, a.seconds, p_deploys, p_ticks);

  -- what fell, against the snapshot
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
  v_fallen := array(select distinct jsonb_array_elements_text(case when jsonb_typeof(p_fallen) = 'array' then p_fallen else '[]'::jsonb end));
  if exists (select 1 from unnest(v_fallen) i
             where i = 'hero' or not exists (select 1 from jsonb_array_elements(a.defenders) e where e->>'id' = i)) then
    raise exception 'That raid killed guards who weren''t there.';
  end if;
  select count(*) filter (where e->>'type' not in ('wall', 'trap', 'bombtrap', 'tarpit')),
         count(*) filter (where e->>'type' not in ('wall', 'trap', 'bombtrap', 'tarpit') and e->>'id' = any(v_ids)),
         coalesce(bool_or(e->>'type' = 'townhall' and e->>'id' = any(v_ids)), false)
    into v_countable, v_down, v_thdown
  from jsonb_array_elements(a.layout) e;
  v_destruction := case when v_countable = 0 then 0 else floor(100.0 * v_down / v_countable)::integer end;
  v_stars := (v_destruction >= coalesce((r->>'star_percent')::integer, 50))::integer + v_thdown::integer + (v_destruction = 100)::integer;

  -- A raid that was really fought pays: troops landed, and it took at least
  -- half its own length in real time (nothing finishes faster than it's played).
  v_fought := jsonb_array_length(p_deploys) > 0
              and extract(epoch from now() - a.created_at) >= p_ticks / (r->>'ticks_per_second')::numeric / 2;

  t := public.game__wild_tier(w, a.slot);
  pay := t->'pay';
  perform 1 from public.game_profiles where profile_id = p_profile for update;
  if v_fought then
    -- gold: by how much fell, up to what's left of the day's cap
    v_full := (pay->'gold'->>0)::integer + (pay->'gold'->>1)::integer * a.power;
    v_gold := floor(v_full * v_destruction / 100.0)::integer;
    v_cap := (w->>'goldPerDay')::integer;
    v_today := public.game__wild_gold_today(p_profile, a.day);
    v_paid := greatest(0, least(v_gold, v_cap - v_today));
    -- XP to every hero that came, more for each star
    v_xp := (pay->'xp'->>0)::integer + (pay->'xp'->>1)::integer * v_stars;
    update public.game_characters set xp = xp + v_xp
     where profile_id = p_profile and character in (select e->>'key' from jsonb_array_elements(a.deck) e);
    -- cards for one of them
    v_n := (pay->'cards'->>v_stars)::integer;
    select e->>'key' into v_hero from jsonb_array_elements(a.deck) e order by random() limit 1;
    if v_n > 0 and v_hero is not null then
      v_cards := public.game__add_cards(p_profile, v_hero, v_n);
    end if;
    -- beaten: it rebuilds a rank stronger (the Warlord is done for the week), and pays its gems
    select * into vill from public.game_wild_villages where profile_id = p_profile and slot = a.slot for update;
    v_best_before := coalesce((select (b->>'score')::integer from jsonb_array_elements(public.game__wild_board()) b where (b->>'profile_id')::uuid = p_profile), 0);
    if v_stars >= (w->>'beatStars')::integer
       and coalesce(vill.rank, 1) = a.rank
       and (a.slot <> 'warlord' or vill.week is distinct from a.week) then
      v_beaten := true;
      v_gems := (pay->>'gems')::integer;
    end if;
    insert into public.game_wild_villages (profile_id, slot, rank, week, rebuild_until, beaten, best_stars, updated_at)
    values (p_profile, a.slot,
            case when v_beaten and a.slot <> 'warlord' then a.rank + 1 else a.rank end,
            case when v_beaten and a.slot = 'warlord' then a.week end,
            case when v_beaten and a.slot <> 'warlord' then now() + make_interval(mins => (t->>'rebuildMinutes')::integer) end,
            case when v_beaten then 1 else 0 end, v_stars, now())
    on conflict (profile_id, slot) do update set
      rank = case when v_beaten and a.slot <> 'warlord' then a.rank + 1 else public.game_wild_villages.rank end,
      week = case when v_beaten and a.slot = 'warlord' then a.week else public.game_wild_villages.week end,
      rebuild_until = case when v_beaten and a.slot <> 'warlord' then now() + make_interval(mins => (t->>'rebuildMinutes')::integer) else public.game_wild_villages.rebuild_until end,
      beaten = public.game_wild_villages.beaten + case when v_beaten then 1 else 0 end,
      best_stars = greatest(public.game_wild_villages.best_stars, v_stars),
      updated_at = now();
    update public.game_profiles set gold = gold + v_paid, gems = gems + v_gems, updated_at = now() where profile_id = p_profile;
  end if;

  update public.game_wild_raids
     set status = 'finished', deploys = p_deploys, destroyed = to_jsonb(v_ids), fallen = to_jsonb(v_fallen), ticks = p_ticks,
         stars = v_stars, destruction = v_destruction, town_hall_destroyed = v_thdown,
         gold = v_paid, gems = v_gems, xp = v_xp, cards = v_cards, capped = coalesce(v_paid < v_gold, false), beaten = v_beaten,
         finished_at = now()
   where id = a.id
  returning * into a;

  -- only the last few raids keep their recording
  update public.game_wild_raids set layout = null, deck = null, destroyed = null
   where profile_id = p_profile and status <> 'active' and layout is not null
     and id not in (select id from public.game_wild_raids where profile_id = p_profile and status = 'finished'
                    order by created_at desc limit coalesce((public.game__rrules()->'rivalry'->>'replays_kept')::integer, 3));

  -- a new best (or a Warlord down): the others hear of it in the bell
  if v_beaten then
    v_best_after := coalesce((select (b->>'score')::integer from jsonb_array_elements(public.game__wild_board()) b where (b->>'profile_id')::uuid = p_profile), 0);
    if a.slot = 'warlord' or v_best_after > v_best_before then
      for v_other in select profile_id from public.game_profiles where profile_id <> p_profile loop
        perform public.game__notify(v_other, 'wild', jsonb_build_object(
          'by', p_profile, 'slot', a.slot, 'rank', a.rank, 'week', a.week, 'stars', v_stars), 'wild:' || a.id);
      end loop;
    end if;
  end if;

  return jsonb_build_object(
    'raid', to_jsonb(a), 'wallet', public.game__wallet(p_profile),
    'fought', v_fought,
    'today', jsonb_build_object('gold', public.game__wild_gold_today(p_profile, a.day), 'cap', (w->>'goldPerDay')::integer),
    'village', public.game__wild_village(p_profile, a.slot, w));
end;
$$;

-- --------------------------------------------------------------------
-- Who may call what
-- --------------------------------------------------------------------
revoke all on function public.game__wild_rules() from public, anon, authenticated;
revoke all on function public.game__wild_tier(jsonb, text) from public, anon, authenticated;
revoke all on function public.game__wild_power(jsonb, integer, integer, text, integer) from public, anon, authenticated;
revoke all on function public.game__wild_spec(jsonb, text, integer) from public, anon, authenticated;
revoke all on function public.game__wild_week(uuid) from public, anon, authenticated;
revoke all on function public.game__wild_lord(jsonb, date) from public, anon, authenticated;
revoke all on function public.game__wild_village(uuid, text, jsonb) from public, anon, authenticated;
revoke all on function public.game__wild_gold_today(uuid, date) from public, anon, authenticated;
revoke all on function public.game__wild_board() from public, anon, authenticated;
revoke all on function public.game_wild_open(uuid) from public, anon;
grant execute on function public.game_wild_open(uuid) to authenticated;
revoke all on function public.game_wild_start(uuid, text, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.game_wild_start(uuid, text, jsonb, jsonb, jsonb) to authenticated;
revoke all on function public.game_wild_finish(uuid, uuid, jsonb, jsonb, integer, jsonb) from public, anon;
grant execute on function public.game_wild_finish(uuid, uuid, jsonb, jsonb, integer, jsonb) to authenticated;
