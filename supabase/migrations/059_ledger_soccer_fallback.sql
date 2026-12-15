-- Soccer leagues kept arriving unmapped (Serie A, Turkish Süper Lig, Europa
-- League), each one holding its bets off the ledger until someone noticed.
-- A mapping row with league '*' now catches any league of its sport that has
-- no mapping of its own; an exact league mapping still wins. Only soccer gets
-- one: any soccer league without a mapping files under Soccer (Other).
-- Builds on 050_ledger_pfl_mapping.sql; raises if that text has drifted.
insert into public.ledger_sport_mappings (sport, league, sport_id)
select 'soccer', '*', s.id from public.sports s
where s.abbreviation = 'Soccer (Other)'
  and not exists (select 1 from public.ledger_sport_mappings where sport = 'soccer' and league = '*');

do $repair$
declare
 definition text:=pg_get_functiondef('public.project_ledger_bet(uuid)'::regprocedure);
 mapping_anchor text:=$old$
   and m.league='pfl'))$old$;
begin
 if cardinality(string_to_array(definition,mapping_anchor))<>2 then
  raise exception 'Ledger Bet projection predecessor drift';
 end if;
 definition:=replace(definition,mapping_anchor,$new$
   and m.league='pfl')
  or m.league='*')$new$);
 execute definition;
end $repair$;
