\echo '--- Absence et maladie'
begin;
select t.as('R1');
select t.lives($$select save_day(t.p('E2'), '2026-12-22', '[{"kind":"maladie"}]')$$, 'Resp : pose une maladie à son employé');
select t.lives($$select save_day(t.p('E2'), '2026-12-23', '[{"kind":"absence"}]')$$, 'Resp : pose une absence à son employé');
select t.throws($$select save_day(t.p('E2'), '2026-12-24', '[{"kind":"absence"},{"kind":"midi","start":"11:30","end":"15:00","site":1}]')$$, 'Absence : occupe toute la journée');
reset role;
select t.ok((select kind = 'maladie' and start_time is null and site_id is null from shifts where person_id = t.p('E2') and day = '2026-12-22'), 'Maladie enregistrée sans horaire');
rollback;
