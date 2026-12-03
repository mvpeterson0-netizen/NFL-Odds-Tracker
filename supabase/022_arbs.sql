-- Stix arb placements (Michael, 2026-12-03): each user's own log of the two bets they placed on an Arbitrage opportunity.
-- Run once in the Supabase SQL Editor after 001–021. Safe to re-run.
-- Touches: ONE new table (arbs) and one new function/trigger. No existing table, row, function or policy is changed.
--
-- A user can see, add and remove only their own rows. Rows can't be edited. The database refuses adding or removing one
-- once the game has kicked off (same rule as picks; the phone's clock is never used). The unit size and time saved with
-- a row are set by the server.

create table if not exists public.arbs (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  game_id     text not null references public.games (game_id),
  week        int  not null check (week between 1 and 30),
  player_id   text not null check (length(player_id) between 1 and 40),
  player_name text not null check (length(player_name) between 1 and 80),
  pos         text check (length(pos) <= 8),
  market      text not null check (length(market) between 1 and 40),
  over_book   text not null check (length(over_book) between 1 and 40),
  over_line   numeric(6,1) not null,
  over_odds   int not null check (over_odds >= 100 or over_odds <= -100),
  over_stake  numeric(10,2) not null check (over_stake > 0 and over_stake <= 1000000),
  under_book  text not null check (length(under_book) between 1 and 40),
  under_line  numeric(6,1) not null,
  under_odds  int not null check (under_odds >= 100 or under_odds <= -100),
  under_stake numeric(10,2) not null check (under_stake > 0 and under_stake <= 1000000),
  unit_size   numeric(10,2) not null check (unit_size > 0),   -- the user's unit size when it was locked in
  placed_at   timestamptz not null default now()
);
create index if not exists arbs_user_idx on public.arbs (user_id);
alter table public.arbs enable row level security;
drop policy if exists "read own arbs"   on public.arbs;
drop policy if exists "add own arbs"    on public.arbs;
drop policy if exists "delete own arbs" on public.arbs;
create policy "read own arbs"   on public.arbs for select to authenticated using (user_id = auth.uid());
create policy "add own arbs"    on public.arbs for insert to authenticated with check (user_id = auth.uid());
create policy "delete own arbs" on public.arbs for delete to authenticated using (user_id = auth.uid());
revoke all on public.arbs from anon, authenticated;
grant select, insert, delete on public.arbs to authenticated;

create or replace function public.enforce_arb_lock() returns trigger
language plpgsql security invoker set search_path = public as $$
declare ko timestamptz; wk int; us numeric(10,2);
begin
  -- Only app users are locked. Admin (SQL Editor, server key) can fix rows.
  if current_user not in ('authenticated', 'anon') then
    return coalesce(new, old);
  end if;
  select kickoff, week into ko, wk from public.games where game_id = coalesce(new.game_id, old.game_id);
  if tg_op = 'DELETE' then
    if ko is null or now() >= ko then
      raise exception 'This arb is locked: the game has started.' using errcode = 'P0001';
    end if;
    return old;
  end if;
  if ko is null then raise exception 'Unknown game.' using errcode = 'P0001'; end if;
  if now() >= ko then raise exception 'Too late: the game has started.' using errcode = 'P0001'; end if;
  select unit_size into us from public.profiles where id = new.user_id;
  new.week := wk;
  new.unit_size := coalesce(us, 10);
  new.placed_at := now();
  return new;
end $$;
drop trigger if exists arbs_lock on public.arbs;
create trigger arbs_lock before insert or delete on public.arbs
  for each row execute function public.enforce_arb_lock();
