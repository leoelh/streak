-- ====================================================================
-- 2026-12 — Optional, once: move the old game lines out of the chat.
-- Run after 2026-12-kindlekeep-rivalry.sql.
--
-- Until now, tic-tac-toe and Connect 4 wrote a line into the chat on every
-- move ("aya played — your turn in Connect 4 🎯"). The app no longer does;
-- game events go to the bell. This moves the lines already in the chat to
-- the bell (as read notifications) and deletes them from `messages`, so the
-- chat holds only what you typed.
--
-- It matches only the exact sentences the app wrote, for the two board
-- games. To see what it would move before running it:
--
--   select sender_id, recipient_id, body, created_at from public.messages
--   where body ~ '^.+ played — your turn in (Tic-tac-toe|Connect 4) 🎯$'
--      or body ~ '^.+ started a game of (Tic-tac-toe|Connect 4) — your turn 🎯$'
--      or body ~ '^.+ won at (Tic-tac-toe|Connect 4) 🏆 Rematch\?$'
--      or body ~ '^(Tic-tac-toe|Connect 4) ended in a draw 🤝$'
--      or body ~ '^.+ resigned — you win (Tic-tac-toe|Connect 4) 🏆$'
--      or body ~ '^.+ wants a rematch — your turn in (Tic-tac-toe|Connect 4) 🎯$';
--
-- The bell keeps 30 days of notifications, so lines older than that are
-- cleared the next time anyone opens the game.
-- ====================================================================

with moved as (
  delete from public.messages
  where body ~ '^.+ played — your turn in (Tic-tac-toe|Connect 4) 🎯$'
     or body ~ '^.+ started a game of (Tic-tac-toe|Connect 4) — your turn 🎯$'
     or body ~ '^.+ won at (Tic-tac-toe|Connect 4) 🏆 Rematch\?$'
     or body ~ '^(Tic-tac-toe|Connect 4) ended in a draw 🤝$'
     or body ~ '^.+ resigned — you win (Tic-tac-toe|Connect 4) 🏆$'
     or body ~ '^.+ wants a rematch — your turn in (Tic-tac-toe|Connect 4) 🎯$'
  returning recipient_id, body, read_at, created_at
)
insert into public.game_notifications (profile_id, type, payload, read_at, created_at)
select recipient_id, 'legacy', jsonb_build_object('body', body), coalesce(read_at, now()), created_at
from moved;
