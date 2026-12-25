-- Anytime TD picks can carry their own units (Michael, 2026-12-25). Every other NFL pick stays 1 unit.
-- Safe to run twice. Changes one rule on public.picks; no rows are changed. cfb_picks is not touched.
alter table public.picks drop constraint if exists picks_units_check;
alter table public.picks add constraint picks_units_check
  check (units = 1 or (market = 'td' and units > 0));
