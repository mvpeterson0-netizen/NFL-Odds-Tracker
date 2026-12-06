-- Stix "🔒 Mortal Locks" (Michael, 2026-12-06): a private group-parlay page under More+ (NFL side).
-- Michael (admin) enters a parlay: one leg per person (Michael, Matt, Austin, Mike, Carter, Brad; a person may sit a parlay out),
-- the total wagered and the final parlay price. The page tracks each leg live and, once every leg is decided, splits the cost of a
-- LOST parlay equally among the people whose legs lost (people whose legs won pay nothing). A parlay that hits owes nothing.
-- Who can open the page: admins, plus accounts an admin grants. View only for granted accounts; only admins add or change anything.
--
-- What it touches: THREE new tables (lock_access, lock_parlays, lock_legs) and new functions. Nothing existing is changed:
-- picks, profiles, admins, games and every other table are not read or written by this script.
-- Safe to re-run. Run once in the Supabase SQL Editor after 001–022.

-- ---------- who may open the page (besides admins) ----------
create table if not exists public.lock_access (
  user_id  uuid primary key references auth.users (id) on delete cascade,
  added_at timestamptz not null default now()
);
alter table public.lock_access enable row level security;
revoke all on public.lock_access from anon, authenticated;   -- only the functions below touch it

create or replace function public.can_view_locks() returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is not null
     and (public.is_admin() or exists (select 1 from public.lock_access where user_id = auth.uid())) $$;
revoke all on function public.can_view_locks() from public, anon;
grant execute on function public.can_view_locks() to authenticated;

-- ---------- parlays and legs ----------
create table if not exists public.lock_parlays (
  id         uuid primary key default gen_random_uuid(),
  title      text not null default '',
  wagered    numeric(10,2) not null check (wagered > 0 and wagered <= 1000000),  -- total cost of the parlay, dollars
  price      integer not null check (price <= -100 or price >= 100),            -- final parlay price, American odds (e.g. 1200 or -150)
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);

create table if not exists public.lock_legs (
  id          uuid primary key default gen_random_uuid(),
  parlay_id   uuid not null references public.lock_parlays (id) on delete cascade,
  member      text not null check (member in ('Michael','Matt','Austin','Mike','Carter','Brad')),
  kind        text not null check (kind in ('prop','spread','total')),
  game_id     text not null,                                   -- nflverse id, e.g. 2026_13_BUF_NE
  player_id   text,                                            -- prop only (nflverse gsis id)
  player_name text,
  pos         text,
  market      text,                                            -- prop only: the app's market id, e.g. rec_yds
  team        text,                                            -- spread only: the team picked (e.g. BUF)
  side        text check (side in ('o','u')),                  -- prop and total
  line        numeric(7,2) not null,                           -- prop line, spread for `team` (e.g. -8.5), or game total
  ruling      text check (ruling in ('hit','miss','push','void')),  -- admin override of the automatic result
  unique (parlay_id, member),
  check ((kind = 'prop'   and player_id is not null and market is not null and side is not null)
      or (kind = 'spread' and team is not null)
      or (kind = 'total'  and side is not null))
);
create index if not exists lock_legs_parlay_idx on public.lock_legs (parlay_id);

alter table public.lock_parlays enable row level security;
alter table public.lock_legs    enable row level security;
drop policy if exists "locks readable by granted" on public.lock_parlays;
drop policy if exists "locks readable by granted" on public.lock_legs;
create policy "locks readable by granted" on public.lock_parlays for select to authenticated using (public.can_view_locks());
create policy "locks readable by granted" on public.lock_legs    for select to authenticated using (public.can_view_locks());
revoke all on public.lock_parlays, public.lock_legs from anon, authenticated;
grant select on public.lock_parlays, public.lock_legs to authenticated;   -- no insert/update/delete: only the admin functions below

-- ---------- admin functions ----------
-- Save a parlay (admins only). p = {"id"?, "title", "wagered", "price", "legs":[{member, kind, game_id, player_id, player_name, pos,
-- market, team, side, line, ruling}]}. With an id the parlay and its legs are replaced. At least 2 legs, at most one per person.
create or replace function public.admin_lock_save_parlay(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare pid uuid; leg jsonb; n int := 0;
begin
  if not is_admin() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if jsonb_typeof(p -> 'legs') is distinct from 'array' or jsonb_array_length(p -> 'legs') < 2 then
    raise exception 'A parlay needs at least 2 legs.' using errcode = 'P0001'; end if;
  if nullif(p ->> 'id', '') is not null then
    pid := (p ->> 'id')::uuid;
    update public.lock_parlays set title = coalesce(p ->> 'title', ''), wagered = (p ->> 'wagered')::numeric, price = (p ->> 'price')::int where id = pid;
    if not found then raise exception 'Parlay not found.' using errcode = 'P0001'; end if;
    delete from public.lock_legs where parlay_id = pid;
  else
    insert into public.lock_parlays (title, wagered, price) values (coalesce(p ->> 'title', ''), (p ->> 'wagered')::numeric, (p ->> 'price')::int) returning id into pid;
  end if;
  for leg in select * from jsonb_array_elements(p -> 'legs') loop
    insert into public.lock_legs (parlay_id, member, kind, game_id, player_id, player_name, pos, market, team, side, line, ruling)
    values (pid, leg ->> 'member', leg ->> 'kind', leg ->> 'game_id', nullif(leg ->> 'player_id', ''), nullif(leg ->> 'player_name', ''), nullif(leg ->> 'pos', ''),
            nullif(leg ->> 'market', ''), nullif(leg ->> 'team', ''), nullif(leg ->> 'side', ''), (leg ->> 'line')::numeric, nullif(leg ->> 'ruling', ''));
    n := n + 1;
  end loop;
  return pid;
end $$;

create or replace function public.admin_lock_delete_parlay(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Not allowed' using errcode = '42501'; end if;
  delete from public.lock_parlays where id = p_id;   -- its legs go with it
end $$;

-- Rule one leg by hand (p_ruling null = back to automatic).
create or replace function public.admin_lock_rule_leg(p_leg uuid, p_ruling text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_ruling is not null and p_ruling not in ('hit','miss','push','void') then raise exception 'Bad ruling' using errcode = 'P0001'; end if;
  update public.lock_legs set ruling = p_ruling where id = p_leg;
end $$;

-- Who has access (admins only). Grant by the email the person signs in with; they must have signed in to Stix at least once.
create or replace function public.admin_lock_access_list() returns table (user_id uuid, email text, added_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Not allowed' using errcode = '42501'; end if;
  return query select a.user_id, u.email::text, a.added_at from public.lock_access a join auth.users u on u.id = a.user_id order by a.added_at;
end $$;

create or replace function public.admin_lock_grant(p_email text) returns void
language plpgsql security definer set search_path = public as $$
declare uid uuid;
begin
  if not is_admin() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select id into uid from auth.users where lower(email) = lower(btrim(p_email)) limit 1;
  if uid is null then raise exception 'No Stix account with that email has signed in yet.' using errcode = 'P0001'; end if;
  insert into public.lock_access (user_id) values (uid) on conflict (user_id) do nothing;
end $$;

create or replace function public.admin_lock_revoke(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Not allowed' using errcode = '42501'; end if;
  delete from public.lock_access where user_id = p_user;
end $$;

revoke all on function public.admin_lock_save_parlay(jsonb), public.admin_lock_delete_parlay(uuid), public.admin_lock_rule_leg(uuid, text),
  public.admin_lock_access_list(), public.admin_lock_grant(text), public.admin_lock_revoke(uuid) from public, anon;
grant execute on function public.admin_lock_save_parlay(jsonb), public.admin_lock_delete_parlay(uuid), public.admin_lock_rule_leg(uuid, text),
  public.admin_lock_access_list(), public.admin_lock_grant(text), public.admin_lock_revoke(uuid) to authenticated;
