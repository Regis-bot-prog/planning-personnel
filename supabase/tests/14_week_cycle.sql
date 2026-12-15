\echo '--- Cycle masqué certaines semaines'
begin;
select t.as('R1');
select t.throws($$select set_week_cycle(1::smallint, '2026-12-28', false)$$, 'Resp : ne choisit pas l''affichage du cycle');
select t.as('G');
select t.lives($$select set_week_cycle(1::smallint, '2026-12-28', false)$$, 'Gérant : masque le cycle d''une semaine');
reset role;
select t.ok((select hide_cycle and status = 'brouillon' from weeks where site_id = 1 and monday = '2026-12-28'), 'Semaine créée en brouillon, cycle masqué');
select t.as('G');
select set_week_cycle(1::smallint, '2026-12-28', true);
reset role;
select t.ok((select not hide_cycle from weeks where site_id = 1 and monday = '2026-12-28'), 'Cycle de nouveau affiché');
select t.as('A');
select t.lives($$select set_week_cycle(3::smallint, '2026-12-28', false)$$, 'Assistant : masque le cycle d''un de ses points de vente');
select t.throws($$select set_week_cycle(2::smallint, '2026-12-28', false)$$, 'Assistant : pas pour un autre point de vente');
reset role;
rollback;
