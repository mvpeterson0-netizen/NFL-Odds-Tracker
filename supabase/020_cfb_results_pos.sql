-- Stix CFB — results with player positions in one read (database only until the app update in the same PR ships).
-- Run once in Supabase: Dashboard → SQL Editor → paste → Run.
-- Safe to re-run: it replaces its own view.
--
-- Why this exists: the CFB pages download box-score results, then ask cfb_players for each player's position in a
-- second round of requests. This view returns both at once, so that second round goes away.
--
-- What it touches: ONE new view, cfb_results_pos (cfb_results + cfb_players.pos). No table is changed; nothing is
-- stored. security_invoker = true: the view runs with the reader's own rights, so the same rule as the two tables
-- applies (only signed-in users who confirmed 21+ see any rows). Signed-out visitors are refused.

create or replace view public.cfb_results_pos with (security_invoker = true) as
  select r.game_id, r.athlete_id, r.player_name, r.team_name,
         r.pass_att, r.pass_yds, r.rush_att, r.rush_yds, r.rec, r.rec_yds,
         coalesce(p.pos, '') as pos                     -- '' when ESPN's roster has no position for him (same as the app today)
  from public.cfb_results r
  left join public.cfb_players p on p.athlete_id = r.athlete_id;

revoke all on public.cfb_results_pos from public, anon;
grant select on public.cfb_results_pos to authenticated;
