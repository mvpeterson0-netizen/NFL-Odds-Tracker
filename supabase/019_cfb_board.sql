-- Stix CFB — pre-built board rows (database only; nothing in the app reads this yet).
-- Run once in Supabase: Dashboard → SQL Editor → paste → Run.
-- Safe to re-run: it only creates things that don't exist yet and replaces its own policies.
--
-- Why this exists: the CFB pages download every captured line (every pull, every book) and boil them down on the phone
-- to one row per game + market + player. That is the slow part of the CFB side. The pipeline now does the same boiling
-- down after each run and saves the result here, so the app can later download a few rows instead of all of them.
-- Step 1a (this script): the pipeline fills these tables; the app still reads cfb_lines exactly as before.
-- Step 1b (later, separate approval): the app switches to reading cfb_board once the two are shown to match.
--
-- What it touches: TWO new tables, cfb_board and cfb_board_state. cfb_lines, cfb_picks and every other table
-- (CFB and NFL) are not changed. Same privacy as the other CFB tables: only signed-in users who confirmed 21+ can read;
-- only the server key writes. Both tables can be rebuilt from cfb_lines at any time (they hold no original data):
-- emptying cfb_board_state makes the next pipeline run rebuild every game.

create table if not exists public.cfb_board (
  game_id      text not null references public.cfb_games (game_id),
  market       text not null check (market in ('player_pass_yds','player_rush_yds','player_reception_yds')),
  player_key   text not null,                         -- player name normalized the same way the app does (cfb.js norm)
  player_name  text not null,                         -- as the main book wrote it
  kind         text not null check (kind in ('first','pregame')),  -- pregame = graded line (~1 h before kickoff) captured; else first-posted
  books        jsonb not null,                        -- [{book, line, over_price, under_price, captured_utc}], latest per book, DraftKings, FanDuel, then A–Z; first = main line
  built_utc    timestamptz not null,
  primary key (game_id, market, player_key)
);

create table if not exists public.cfb_board_state (
  game_id    text primary key references public.cfb_games (game_id),
  built_utc  timestamptz not null,                    -- when this game's board rows were last rebuilt
  pull_id    bigint not null,                         -- newest successful cfb_pulls.id for this game included in the rebuild
  lines      int not null                             -- cfb_lines rows the rebuild read (for checking)
);
create index if not exists cfb_board_state_pull_idx on public.cfb_board_state (pull_id);

do $$
declare t text;
begin
  foreach t in array array['cfb_board','cfb_board_state'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "cfb read for 21+" on public.%I', t);
    execute format('create policy "cfb read for 21+" on public.%I for select to authenticated using (public.cfb_ok())', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke insert, update, delete, truncate on public.%I from authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;
