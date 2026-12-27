\echo '--- Fin de contrat et changement de point de vente datés'
begin;
select t.as('G');
update people set end_date = '2027-03-07' where id = t.p('E2');
select t.lives($$select save_day(t.p('E2'), '2027-03-07', '[{"kind":"midi","start":"11:30","end":"15:00","site":1}]')$$, 'Service le dernier jour du contrat : accepté');
select t.throws($$select save_day(t.p('E2'), '2027-03-08', '[{"kind":"midi","start":"11:30","end":"15:00","site":1}]')$$, 'Service après la fin du contrat : refusé');
select change_home_site(t.p('E1'), 2::smallint, 3::smallint, '2027-03-10');
reset role;
select t.ok((select home_site = 2 and second_site = 3 and prev_home_site = 1 and prev_second_site is null and site_from = '2027-03-08' from people where id = t.p('E1')), 'Passage d''un point de vente à deux autres, à partir du lundi 8/03');
select t.as('R1');
select t.eq(t.count($$select id from people where id = t.p('E1')$$), 1, 'Ancien responsable : voit toujours la fiche');
select t.as('R2');
select t.eq(t.count($$select id from people where id = t.p('E1')$$), 1, 'Nouveau responsable : voit la fiche');
reset role;
rollback;
