-- ====================================================================
-- 2026-11 — Games: solo high scores, the daily challenge, and
-- turn-based matches between profiles
-- Run this whole file once in the Supabase SQL editor before deploying
-- the new UI. Safe to run again: every statement checks before it acts.
--
-- Same access rule as everywhere else in the project: signed in means
-- full read and write on every row, signed out means nothing.
-- ====================================================================


-- Solo scores ---------------------------------------------------------
-- One row per finished round of spear fishing or archery.
-- `daily_date` is null for free play. For the daily challenge it is the
-- day the round belongs to, and the unique index below is what makes it
-- one try per day: the row is written when the round *starts* (score 0,
-- finished_at null), then updated with the final score, so closing the
-- app halfway through can't buy a second attempt.
-- Postgres treats nulls as distinct in a unique index, so free-play rows
-- (daily_date null) are never limited by it.
create table if not exists public.game_scores (
  id           uuid primary key default gen_random_uuid(),
  profile_id   uuid not null references public.profiles(id) on delete cascade,
  game         text not null check (game in ('fishing', 'archery')),
  score        integer not null default 0 check (score between 0 and 1000000),
  daily_date   date,
  finished_at  timestamptz,
  created_at   timestamptz not null default now()
);

create unique index if not exists game_scores_one_daily_try
  on public.game_scores (profile_id, game, daily_date);

-- "Best score per profile per game" is one indexed lookup.
create index if not exists idx_game_scores_best
  on public.game_scores (profile_id, game, score desc);

create index if not exists idx_game_scores_daily
  on public.game_scores (daily_date)
  where daily_date is not null;

alter table public.game_scores enable row level security;

drop policy if exists game_scores_authenticated on public.game_scores;
create policy game_scores_authenticated
  on public.game_scores for all to authenticated
  using (true) with check (true);


-- Turn-based matches ----------------------------------------------------
-- Tic-tac-toe and Connect 4, played a move at a time, hours apart if need be.
-- `board` is a flat jsonb array, row by row from the top-left: 9 cells for
-- tic-tac-toe, 42 (6 rows of 7) for Connect 4. Each cell is 0 (empty), 1
-- (player_one's piece) or 2 (player_two's).
-- `moves` is the same game as a list of cell indices in the order played,
-- which is what lets the board animate the move you haven't seen yet.
-- `move_count` guards against two devices moving at once: a move is only
-- written where the count is still the one the board was read at.
-- `turn` is whose move it is, and is null once the match is over.
-- `winner` is null for a draw (and while the match is still going).
create table if not exists public.game_matches (
  id           uuid primary key default gen_random_uuid(),
  game         text not null check (game in ('tictactoe', 'connect4')),
  player_one   uuid not null references public.profiles(id) on delete cascade,
  player_two   uuid not null references public.profiles(id) on delete cascade,
  board        jsonb not null,
  moves        jsonb not null default '[]'::jsonb,
  move_count   integer not null default 0 check (move_count between 0 and 42),
  turn         uuid references public.profiles(id) on delete cascade,
  winner       uuid references public.profiles(id) on delete set null,
  win_line     jsonb,
  status       text not null default 'active'
               check (status in ('active', 'won', 'draw', 'resigned')),
  rematch_of   uuid references public.game_matches(id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  finished_at  timestamptz,
  constraint game_matches_two_players check (player_one <> player_two),
  constraint game_matches_turn_when_active check ((status = 'active') = (turn is not null))
);

-- The nav dot asks one question on every page: is it my move anywhere?
create index if not exists idx_game_matches_turn
  on public.game_matches (turn)
  where status = 'active';

create index if not exists idx_game_matches_players
  on public.game_matches (player_one, player_two, updated_at desc);

alter table public.game_matches enable row level security;

drop policy if exists game_matches_authenticated on public.game_matches;
create policy game_matches_authenticated
  on public.game_matches for all to authenticated
  using (true) with check (true);
