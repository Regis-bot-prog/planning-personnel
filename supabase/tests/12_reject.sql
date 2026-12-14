\echo '--- Refus des modifications'
begin;
select t.as('R1');
select save_day(t.p('E1'), '2026-12-14', '[{"kind":"continu","start":"09:00","end":"17:00","site":1}]');
select t.throws($$select reject_changes(1::smallint, '2026-12-14')$$, 'Resp : ne peut pas refuser');
select t.as('G');
select t.lives($$select reject_changes(1::smallint, '2026-12-14')$$, 'Gérant : refuse les modifications');
reset role;
select t.ok((select bool_and(kind = 'midi') from shifts where person_id = t.p('E1') and day = '2026-12-14' and site_id = 1), 'Planning revenu à la version publiée (midi)');
select t.ok((select bool_and(kind = 'midi') from published_shifts where person_id = t.p('E1') and day = '2026-12-14'), 'Copie publiée inchangée');
select t.ok((select status = 'publiee' and submitted_at is null from weeks where site_id = 1 and monday = '2026-12-14'), 'Semaine de nouveau publiée');
select dispatch_notification_events();
select t.eq(t.sys_count($$select * from outbox where recipient_id = t.p('E1')$$), 0, 'Employé : aucun avis');
select t.as('G');
select t.throws($$select reject_changes(1::smallint, '2026-12-14')$$, 'Rien à refuser : refusé');
reset role;
rollback;
