-- The first Serie A bet (Sassuolo vs Venezia, Dec 7) and a Turkish Süper Lig
-- bet (Caykur Rizespor vs Galatasaray, Dec 4) were refused for want of a
-- mapping. Both leagues file under the existing Soccer (Other) sport.
insert into public.ledger_sport_mappings (sport, league, sport_id)
select v.sport, v.league, s.id
from (values ('soccer', 'serie_a'), ('soccer', 'turkish_super_lig')) as v(sport, league)
cross join public.sports s
where s.abbreviation = 'Soccer (Other)'
  and not exists (select 1 from public.ledger_sport_mappings m where m.sport = v.sport and m.league = v.league);
