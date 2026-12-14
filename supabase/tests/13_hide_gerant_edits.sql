\echo '--- Modifications du gérant cachées avant validation'
begin;
select t.as('G');
select save_day(t.p('E1'), '2026-12-14', '[{"kind":"continu","start":"09:00","end":"17:00","site":1}]');
reset role;
select t.ok((select gerant_editing from weeks where site_id = 1 and monday = '2026-12-14'), 'Semaine marquée « en cours de modification par le gérant »');
select t.as('R1');
select t.ok((select bool_and(kind = 'midi') from published_shifts where person_id = t.p('E1') and day = '2026-12-14'), 'Resp : lit la version publiée');
select t.throws($$select save_day(t.p('E2'), '2026-12-15', '[{"kind":"midi","start":"11:30","end":"15:00","site":1}]')$$, 'Resp : ne modifie pas pendant que le gérant modifie');
select t.as('G');
select publish_week(1::smallint, '2026-12-14');
reset role;
select t.ok((select not gerant_editing from weeks where site_id = 1 and monday = '2026-12-14'), 'Après validation : plus « en cours »');
select t.as('R1');
select t.lives($$select save_day(t.p('E2'), '2026-12-15', '[{"kind":"midi","start":"11:30","end":"15:00","site":1}]')$$, 'Resp : peut de nouveau modifier');
reset role;
rollback;
