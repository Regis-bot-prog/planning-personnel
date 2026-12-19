\echo '--- Base hebdomadaire datée'
begin;
select t.as('G');
select change_weekly_base(t.p('E4'), 30, '2027-03-10');
reset role;
select t.ok((select weekly_base = 30 from people where id = t.p('E4')), 'Nouvelle base enregistrée');
select t.ok((select weekly_base = 24 from base_history where person_id = t.p('E4') and until_monday = '2027-03-08'), 'Ancienne base gardée jusqu''à la semaine du 8 mars');
select t.as('G');
select t.throws($$select change_weekly_base(t.p('E4'), 32, '2027-02-01')$$, 'Changement antérieur à un changement plus récent : refusé');
select change_weekly_base(t.p('E4'), 35, '2027-04-05');
reset role;
select t.eq(t.sys_count($$select * from base_history where person_id = t.p('E4')$$), 2, 'Deux changements successifs gardés');
select t.as('E1');
select t.throws($$select change_weekly_base(t.p('E4'), 10, '2027-05-03')$$, 'Employé : ne peut pas changer une base');
select t.eq(t.count($$select * from base_history where person_id = t.p('E4')$$), 0, 'Employé : ne voit pas la base d''un autre point de vente');
reset role;
rollback;
