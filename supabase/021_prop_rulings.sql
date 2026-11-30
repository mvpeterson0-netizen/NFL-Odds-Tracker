-- Stix admin rulings (Michael, 2026-11-29): when a game is over and a prop shows no Hit or Miss (player not in the box score,
-- stats missing), an admin can rule what the prop did. The ruling is about the PROP, not one person's pick: "Under" means the
-- Under hit, so every user's Under pick on that player/market/game is a Hit and every Over pick is a Miss. It is used only when
-- the app has no stat-based Hit/Miss; a real stat result always wins. Rulings also feed the signal records.
-- Touches: ONE new table (prop_rulings) and three new functions. No existing table, row or function is changed.
-- Safe to re-run. Run once in the Supabase SQL Editor after 001–020.

create table if not exists public.prop_rulings (
  sport     text not null check (sport in ('nfl', 'cfb')),
  game_id   text not null,
  player_id text not null,                          -- NFL: nflverse gsis id. CFB: ESPN athlete id.
  market    text not null,                          -- same market keys the picks use, e.g. player_reception_yds
  outcome   text not null check (outcome in ('over', 'under')),
  ruled_by  uuid references auth.users (id) on delete set null,
  ruled_at  timestamptz not null default now(),
  primary key (sport, game_id, player_id, market)
);
alter table public.prop_rulings enable row level security;
drop policy if exists "anyone can read rulings" on public.prop_rulings;
create policy "anyone can read rulings" on public.prop_rulings for select to anon, authenticated using (true);
-- nobody changes rulings directly; only the admin functions below
revoke all on public.prop_rulings from anon, authenticated;
grant select on public.prop_rulings to anon, authenticated;

-- Rule a prop (admins only). Refuses a game that has not been over for at least 3 hours.
create or replace function public.admin_rule_prop(p_sport text, p_game text, p_player text, p_market text, p_outcome text)
returns void language plpgsql security definer set search_path = public as $$
declare ko timestamptz;
begin
  if not is_admin() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_sport = 'nfl' then select kickoff into ko from public.games where game_id = p_game;
  elsif p_sport = 'cfb' then select kickoff into ko from public.cfb_games where game_id = p_game;
  else raise exception 'Unknown sport' using errcode = 'P0001'; end if;
  if ko is null then raise exception 'Unknown game' using errcode = 'P0001'; end if;
  if now() < ko + interval '3 hours' then raise exception 'The game is not over yet.' using errcode = 'P0001'; end if;
  if p_outcome not in ('over', 'under') then raise exception 'Outcome must be over or under' using errcode = 'P0001'; end if;
  insert into public.prop_rulings (sport, game_id, player_id, market, outcome, ruled_by)
  values (p_sport, p_game, p_player, p_market, p_outcome, auth.uid())
  on conflict (sport, game_id, player_id, market)
  do update set outcome = excluded.outcome, ruled_by = excluded.ruled_by, ruled_at = now();
end $$;

-- Remove a ruling (admins only)
create or replace function public.admin_clear_ruling(p_sport text, p_game text, p_player text, p_market text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Not allowed' using errcode = '42501'; end if;
  delete from public.prop_rulings where sport = p_sport and game_id = p_game and player_id = p_player and market = p_market;
end $$;

revoke all on function public.admin_rule_prop(text, text, text, text, text) from public, anon;
revoke all on function public.admin_clear_ruling(text, text, text, text) from public, anon;
grant execute on function public.admin_rule_prop(text, text, text, text, text) to authenticated;
grant execute on function public.admin_clear_ruling(text, text, text, text) to authenticated;
