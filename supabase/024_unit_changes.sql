-- Unit change log: one row per date a user's unit size changed. A bet counts at the unit in effect on the day it was placed.
-- The first change also saves the earlier unit, dated 2000-01-01. profiles.unit_size stays = the unit in effect today
-- (the app keeps it in step). Picks and arbs themselves are not touched. Safe to run more than once.
create table if not exists public.unit_changes (
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  start_date date not null,
  unit_size  numeric(10,2) not null check (unit_size > 0 and unit_size <= 100000),
  created_at timestamptz not null default now(),
  primary key (user_id, start_date)
);
alter table public.unit_changes enable row level security;
drop policy if exists "read own unit changes"   on public.unit_changes;
drop policy if exists "add own unit changes"    on public.unit_changes;
drop policy if exists "change own unit changes" on public.unit_changes;
drop policy if exists "delete own unit changes" on public.unit_changes;
create policy "read own unit changes"   on public.unit_changes for select to authenticated using (user_id = auth.uid());
create policy "add own unit changes"    on public.unit_changes for insert to authenticated with check (user_id = auth.uid());
create policy "change own unit changes" on public.unit_changes for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "delete own unit changes" on public.unit_changes for delete to authenticated using (user_id = auth.uid());
revoke all on public.unit_changes from anon, authenticated;
grant select, insert, update, delete on public.unit_changes to authenticated;
