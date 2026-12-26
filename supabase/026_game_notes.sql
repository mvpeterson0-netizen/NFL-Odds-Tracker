-- Stix game notes (Michael, 2026-12-25; NFL side): private notes taken while watching games.
-- Owner only: a row can be read, added or deleted only by the account that wrote it, and only if that account is an admin.
-- One NEW table. picks, profiles, admins and every other table are not changed. Safe to run twice.
create table if not exists public.game_notes (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  body       text not null check (char_length(body) between 1 and 2000),
  player_ids text[] not null check (cardinality(player_ids) between 1 and 12),
  game_id    text,          -- e.g. 2026_16_LA_SEA
  snapshot   jsonb not null default '{}'::jsonb check (pg_column_size(snapshot) < 20000)  -- score, clock, each player's stats and lines at save time
);
create index if not exists game_notes_user_idx on public.game_notes (user_id, created_at desc);
alter table public.game_notes enable row level security;
revoke all on public.game_notes from anon, authenticated;
grant select, insert, delete on public.game_notes to authenticated;
drop policy if exists "own notes read" on public.game_notes;
drop policy if exists "own notes add" on public.game_notes;
drop policy if exists "own notes delete" on public.game_notes;
create policy "own notes read"   on public.game_notes for select to authenticated using (user_id = auth.uid() and public.is_admin());
create policy "own notes add"    on public.game_notes for insert to authenticated with check (user_id = auth.uid() and public.is_admin());
create policy "own notes delete" on public.game_notes for delete to authenticated using (user_id = auth.uid() and public.is_admin());
