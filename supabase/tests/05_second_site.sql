-- Employé rattaché à deux points de vente (E3 : Gare + Centre-ville).
\echo '--- Second point de vente'
begin;
select t.throws($$update people set second_site = 2 where id = t.p('E3')$$, 'Second point : différent du point principal');
select t.throws($$update people set second_site = 1 where id = t.p('G')$$, 'Second point : pas pour le gérant');
update people set second_site = 1 where id = t.p('E3');
select t.as('R1');
select t.eq(t.count($$select * from shifts where person_id = t.p('E3') and day between '2026-12-21' and '2026-12-27'$$), 1,
  'Resp Centre : voit la semaine de E3 même sans service chez lui (second point)');
select t.eq(t.count($$select id from people where id = t.p('E3')$$), 1, 'Resp Centre : voit la fiche de E3');
select t.lives($$insert into shifts (person_id, day, slot, kind, start_time, end_time, site_id)
  values (t.p('E3'), '2026-12-21', 2, 'soir', '18:30', '23:00', 1)$$,
  'Resp Centre : place E3 le soir chez lui un jour où il est à la Gare le midi');
select t.lives($$insert into shifts (person_id, day, slot, kind, start_time, end_time, site_id)
  values (t.p('E3'), '2026-12-24', 1, 'conge', null, null, null)$$, 'Resp Centre : pose un congé à E3');
select t.eq(t.affected($$update shifts set start_time = '11:00' where person_id = t.p('E3') and site_id = 2$$), 0,
  'Resp Centre : ne modifie pas les services de E3 à la Gare');
select t.eq(t.count($$select * from shifts where person_id = t.p('E4')$$), 0, 'Resp Centre : ne voit toujours pas E4');
rollback;

begin;
update people set second_site = 1 where id = t.p('E3');
select t.as('G');
select save_day(t.p('E3'), '2026-12-15', '[{"kind":"midi","start":"11:30","end":"15:00","site":2}]'::jsonb);
reset role;
insert into weeks (site_id, monday, status) values (2, '2026-12-14', 'publiee') on conflict (site_id, monday) do update set status = 'publiee';
select t.as('G');
select save_day(t.p('E3'), '2026-12-18', '[{"kind":"midi","start":"11:30","end":"15:00","site":2}]'::jsonb);
reset role;
select dispatch_notification_events();
select t.ok(not exists (select 1 from outbox where recipient_id = t.p('R1')),
  'Avis : rien n''est envoyé tant que le gérant n''a pas validé sa modification');
rollback;
