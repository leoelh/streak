-- Kindlekeep: the 24-hero roster and how each hero is found.
--
-- Run this in the Supabase SQL editor after every other Kindlekeep file,
-- then run 2026-12-kindlekeep-raids.sql again (its raid rules row now
-- lists the new heroes' energy and specials). Safe to re-run. Nobody loses
-- a hero, a level or a card: this only adds.
--
--   1. Six new heroes in the catalogue: Shadow Rogue, Banner Captain,
--      Necromancer, Berserker, Paladin, Bone Sniper (24 in all).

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
