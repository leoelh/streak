-- Kindlekeep: the 24-hero roster and how each hero is found.
--
-- Run this in the Supabase SQL editor after every other Kindlekeep file,
-- then run 2026-12-kindlekeep-raids.sql again (its raid rules row now
-- lists the new heroes' energy and specials). Safe to re-run. Nobody loses
-- a hero, a level or a card: this only adds.
--
--   1. Six new heroes in the catalogue: Shadow Rogue, Banner Captain,
--      Necromancer, Berserker, Paladin, Bone Sniper (24 in all).
--   2. How each hero is found (game_character_types.unlock / unlock_at /
--      unlock_key), the same table as UNLOCKS in js/keep-data.js.
--   3. Chests only hold heroes you have or your town hall has opened.
--   4. Each habit streak milestone brings its own hero (legendary at 100).
--   5. The Warlord achievement's chest and Gold-league season chests bring theirs.
--   6. Every keep has the four starters (existing keeps get the two new ones).
--   7. Beating a campaign world's boss brings that world's hero (and
--      worlds already beaten bring theirs now).
--   8. The merchant sells only heroes you could have from a chest.

-- --------------------------------------------------------------------
-- 1. The new heroes
-- --------------------------------------------------------------------
insert into public.game_character_types (key, rarity, sort) values
  ('shadow', 'rare', 19),
  ('captain', 'epic', 20),
  ('necromancer', 'epic', 21),
  ('berserker', 'rare', 22),
  ('paladin', 'legendary', 23),
  ('sniper', 'rare', 24)
on conflict (key) do update set rarity = excluded.rarity, sort = excluded.sort;


-- --------------------------------------------------------------------
-- 2. How each hero is found. MIRRORS UNLOCKS in js/keep-data.js
--    (tests/raid-sim.mjs checks the two).
--      starter      every keep starts with it
--      streak       the habit streak chest at unlock_at days brings it
--      townhall     chests can hold it once the town hall is unlock_at
--      campaign     beating world unlock_at's boss (level 20) brings it
--      achievement  the chest of achievement unlock_key brings it
--      season       a season chest from league unlock_key or higher brings it
-- --------------------------------------------------------------------
alter table public.game_character_types add column if not exists unlock text;
alter table public.game_character_types add column if not exists unlock_at integer;
alter table public.game_character_types add column if not exists unlock_key text;

-- unlocks:begin
update public.game_character_types t set unlock = v.unlock, unlock_at = v.unlock_at, unlock_key = v.unlock_key
from (values
  ('knight', 'starter', null::integer, null::text),
  ('archer', 'starter', null, null),
  ('scout', 'starter', null, null),
  ('wallbreaker', 'starter', null, null),
  ('shieldmaiden', 'streak', 3, null),
  ('berserker', 'streak', 7, null),
  ('firemage', 'streak', 14, null),
  ('captain', 'streak', 30, null),
  ('frostwitch', 'streak', 60, null),
  ('paladin', 'streak', 100, null),
  ('rogue', 'townhall', 1, null),
  ('healer', 'townhall', 1, null),
  ('monk', 'townhall', 1, null),
  ('bomber', 'townhall', 2, null),
  ('sniper', 'townhall', 2, null),
  ('wizard', 'townhall', 3, null),
  ('skyrider', 'townhall', 4, null),
  ('shadow', 'campaign', 1, null),
  ('ram', 'campaign', 2, null),
  ('tamer', 'campaign', 3, null),
  ('giant', 'campaign', 4, null),
  ('golem', 'campaign', 5, null),
  ('stonegolem', 'achievement', null, 'raids_25'),
  ('necromancer', 'season', null, 'gold')
) as v(key, unlock, unlock_at, unlock_key)
where t.key = v.key;
-- unlocks:end

create or replace function public.game__league_rank(p_league text)
returns integer
language sql immutable set search_path = public, pg_temp
as $$
  select case p_league when 'bronze' then 1 when 'silver' then 2 when 'gold' then 3 when 'crystal' then 4 when 'legend' then 5 else 0 end;
$$;

-- --------------------------------------------------------------------
-- 3. What a chest can hold: a hero you have (more cards), or one your town
--    hall has opened up (a new face). Streak, campaign, achievement and
--    season heroes come only their own way. With p_unowned, only new faces.
--    Null if there's none (callers fall back).
-- --------------------------------------------------------------------
create or replace function public.game__pick_character(p_profile uuid, p_rarity text, p_unowned boolean)
returns text
language sql volatile security definer set search_path = public, pg_temp
as $$
  select t.key from public.game_character_types t
  where (p_rarity is null or t.rarity = p_rarity)
    and (
      (not p_unowned and exists (select 1 from public.game_characters c where c.profile_id = p_profile and c.character = t.key))
      or (not exists (select 1 from public.game_characters c where c.profile_id = p_profile and c.character = t.key)
          and (t.unlock is null or (t.unlock = 'townhall' and t.unlock_at <= public.game__town_hall(p_profile)))))
  order by random()
  limit 1;
$$;

-- The hero a way of unlocking brings: one the profile hasn't got yet, of
-- that kind ('streak' at a milestone, 'campaign' for a world, 'achievement'
-- for a key, 'season' up to a league). Null if it's had it already.
create or replace function public.game__unlock_hero(p_profile uuid, p_kind text, p_at integer, p_key text)
returns text
language sql stable security definer set search_path = public, pg_temp
as $$
  select t.key from public.game_character_types t
  where t.unlock = p_kind
    and case p_kind
          when 'streak' then t.unlock_at = p_at
          when 'campaign' then t.unlock_at = p_at
          when 'achievement' then t.unlock_key = p_key
          when 'season' then public.game__league_rank(t.unlock_key) <= public.game__league_rank(p_key)
          else false end
    and not exists (select 1 from public.game_characters c where c.profile_id = p_profile and c.character = t.key)
  order by t.sort
  limit 1;
$$;

-- --------------------------------------------------------------------
-- 4. Chests: the daily chest's cards are a hero you have or one your town
--    hall opened; each streak milestone brings its own hero (cards for it
--    if you have it).
-- --------------------------------------------------------------------
create or replace function public.game__grant_chest(
  p_profile uuid, p_source text, p_source_id text, p_date date, p_milestone integer
)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_id uuid;
  v_gold integer;
  v_gems integer;
  v_roll double precision;
  v_rarity text;
  v_character text;
  v_count integer;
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

  if p_source = 'daily_chest' then
    v_gold := 80 + floor(random() * 71)::integer;
    v_gems := case when random() < 0.25 then 1 + floor(random() * 2)::integer else 0 end;
    v_roll := random();
    v_rarity := case
      when v_roll < 0.02 then 'legendary'
      when v_roll < 0.12 then 'epic'
      when v_roll < 0.40 then 'rare'
      else 'common' end;
    -- that rarity if there's a hero of it you can get; else any you can
    v_character := coalesce(public.game__pick_character(p_profile, v_rarity, false),
                            public.game__pick_character(p_profile, null, false));
    select rarity into v_rarity from public.game_character_types where key = v_character;
    v_count := case v_rarity
      when 'common' then 6 + floor(random() * 5)::integer
      when 'rare' then 2 + floor(random() * 3)::integer
      when 'epic' then 1 + floor(random() * 2)::integer
      else 1 end;
    if v_character is not null then
      v_cards := v_cards || public.game__add_cards(p_profile, v_character, v_count);
    end if;
  else
    v_gold := 100 + p_milestone * 25;
    v_gems := case
      when p_milestone >= 100 then 40 when p_milestone >= 60 then 25
      when p_milestone >= 30 then 15 when p_milestone >= 14 then 8
      when p_milestone >= 7 then 5 else 2 end;
    -- the milestone's own hero; if you have it already, a stack of its cards
    v_character := public.game__unlock_hero(p_profile, 'streak', p_milestone, null);
    if v_character is not null then
      v_cards := v_cards || public.game__add_cards(p_profile, v_character, 1);
    else
      select key, rarity into v_character, v_rarity from public.game_character_types
       where unlock = 'streak' and unlock_at = p_milestone;
      if v_character is null then
        v_character := public.game__pick_character(p_profile, null, false);
        select rarity into v_rarity from public.game_character_types where key = v_character;
      end if;
      v_count := case v_rarity when 'common' then 20 when 'rare' then 8 when 'epic' then 4 else 2 end;
      if v_character is not null then
        v_cards := v_cards || public.game__add_cards(p_profile, v_character, v_count);
      end if;
    end if;
  end if;

  update public.game_profiles
     set gold = gold + v_gold, gems = gems + v_gems, updated_at = now()
   where profile_id = p_profile;

  v_contents := jsonb_build_object(
    'kind', 'chest',
    'chest', case when p_source = 'daily_chest' then 'daily' else 'streak' end,
    'milestone', p_milestone,
    'gold', v_gold,
    'gems', v_gems,
    'cards', v_cards);

  update public.game_rewards
     set gold = v_gold, gems = v_gems, contents = v_contents
   where id = v_id;

  return v_contents;
end;
$$;

-- --------------------------------------------------------------------
-- 5. Achievement and season chests: their own hero first (the Warlord's
--    chest brings the Stone Golem, a Gold league season chest or better the
--    Necromancer), else cards as before, from heroes you can get.
-- --------------------------------------------------------------------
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
  v_hero text;
begin
  insert into public.game_rewards (profile_id, source, source_id, date)
  values (p_profile, p_source, coalesce(p_source_id, ''), p_date)
  on conflict on constraint game_rewards_once do nothing
  returning id into v_id;
  if v_id is null then
    return null;
  end if;

  v_hero := case p_source
    when 'achievement' then public.game__unlock_hero(p_profile, 'achievement', null, p_source_id)
    when 'season_chest' then public.game__unlock_hero(p_profile, 'season', null, p_source_id)
    else null end;
  if v_hero is not null then
    v_cards := v_cards || public.game__add_cards(p_profile, v_hero, 1);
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

-- --------------------------------------------------------------------
-- 6. The four starters: every keep has them (new keeps when they're made,
--    existing keeps now). Nobody's levels or cards change.
-- --------------------------------------------------------------------
create or replace function public.game__give_starters()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  insert into public.game_characters (profile_id, character)
  select new.profile_id, key from public.game_character_types where unlock = 'starter'
  on conflict do nothing;
  return new;
end;
$$;
drop trigger if exists game_profiles_starters on public.game_profiles;
create trigger game_profiles_starters after insert on public.game_profiles
  for each row execute function public.game__give_starters();

insert into public.game_characters (profile_id, character)
select p.profile_id, t.key from public.game_profiles p cross join public.game_character_types t
where t.unlock = 'starter'
on conflict do nothing;

-- --------------------------------------------------------------------
-- 7. The campaign: beating a world's boss (level 20, any tier) brings that
--    world's hero, once, with a line in the bell.
-- --------------------------------------------------------------------
create or replace function public.game__campaign_hero()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_hero text;
begin
  if new.level = 20 and new.stars >= 1 then
    v_hero := public.game__unlock_hero(new.profile_id, 'campaign', new.world, null);
    if v_hero is not null then
      perform public.game__add_cards(new.profile_id, v_hero, 1);
      perform public.game__notify(new.profile_id, 'hero', jsonb_build_object('hero', v_hero, 'how', 'campaign', 'world', new.world),
        'hero:' || v_hero);
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists game_campaign_progress_hero on public.game_campaign_progress;
create trigger game_campaign_progress_hero after insert or update of stars on public.game_campaign_progress
  for each row execute function public.game__campaign_hero();

-- worlds already beaten before this file: their heroes now
insert into public.game_characters (profile_id, character)
select distinct p.profile_id, t.key
from public.game_campaign_progress p
join public.game_character_types t on t.unlock = 'campaign' and t.unlock_at = p.world
where p.level = 20 and p.stars >= 1
on conflict do nothing;

-- --------------------------------------------------------------------
-- 8. The merchant sells only heroes you could have from a chest: ones you
--    have, and the ones your town hall has opened.
-- --------------------------------------------------------------------
create or replace function public.game_merchant(p_profile uuid)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  m jsonb := (select rules->'merchant' from public.game_keep_rules where id = 1);
  v_today date := public.game__today(p_profile);
  v_roll numeric;
  v_market boolean;
  v_th integer := public.game__town_hall(p_profile);
begin
  if m is null then
    return jsonb_build_object('here', false);
  end if;
  v_roll := mod(abs(('x' || substr(md5('merchant:' || v_today::text), 1, 8))::bit(32)::integer), 1000) / 1000.0;
  v_market := exists (select 1 from public.game_buildings where profile_id = p_profile and type = 'market' and level >= 1);
  if v_roll >= (m->>'chance')::numeric then
    return jsonb_build_object('here', false, 'market', v_market);
  end if;
  return jsonb_build_object(
    'here', v_market,
    'market', v_market,
    'day', v_today,
    'items', (select coalesce(jsonb_agg(jsonb_build_object(
        'character', ct.key, 'rarity', ct.rarity,
        'price', (m->'price'->>ct.rarity)::integer,
        'cards', (m->'cards'->>ct.rarity)::integer,
        'bought', exists (select 1 from public.game_rewards r
                           where r.profile_id = p_profile and r.source = 'merchant' and r.source_id = ct.key and r.date = v_today)
      ) order by md5(ct.key || v_today::text)), '[]'::jsonb)
      from (select t.key, t.rarity from public.game_character_types t
             where exists (select 1 from public.game_characters c where c.profile_id = p_profile and c.character = t.key)
                or t.unlock is null or (t.unlock = 'townhall' and t.unlock_at <= v_th)
             order by md5(t.key || v_today::text) limit (m->>'items')::integer) ct));
end;
$$;

-- --------------------------------------------------------------------
-- Who may call what
-- --------------------------------------------------------------------
revoke execute on function public.game__league_rank(text) from public, anon, authenticated;
revoke execute on function public.game__pick_character(uuid, text, boolean) from public, anon, authenticated;
revoke execute on function public.game__unlock_hero(uuid, text, integer, text) from public, anon, authenticated;
revoke execute on function public.game__grant_chest(uuid, text, text, date, integer) from public, anon, authenticated;
revoke execute on function public.game__grant_prize(uuid, text, text, date, jsonb, jsonb) from public, anon, authenticated;
revoke execute on function public.game__give_starters() from public, anon, authenticated;
revoke execute on function public.game__campaign_hero() from public, anon, authenticated;
revoke execute on function public.game_merchant(uuid) from public, anon;
grant execute on function public.game_merchant(uuid) to authenticated;
