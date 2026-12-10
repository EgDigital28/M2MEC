-- The first Europa League bets (Dec 10) were refused for want of a mapping;
-- the Ledger sends the league as "europa_league". Filed under Soccer (Other),
-- with the Conference League pre-mapped under the same naming.
insert into public.ledger_sport_mappings (sport, league, sport_id)
select v.sport, v.league, s.id
from (values ('soccer', 'europa_league'), ('soccer', 'conference_league')) as v(sport, league)
cross join public.sports s
where s.abbreviation = 'Soccer (Other)'
  and not exists (select 1 from public.ledger_sport_mappings m where m.sport = v.sport and m.league = v.league);
