\echo '--- Revalidation par le gérant'
begin;
select t.as('R1');
select save_day(t.p('E1'), '2026-12-14', '[{"kind":"continu","start":"09:00","end":"17:00","site":1}]');
reset role;
select t.ok((select status = 'soumise' from weeks where site_id = 1 and monday = '2026-12-14'), 'Modif. par un responsable : semaine publiée repassée « à valider »');
select t.as('E1');
select t.ok((select bool_and(kind = 'midi') from published_shifts where day = '2026-12-14'), 'Employé : voit toujours la version publiée (midi)');
select t.throws($$select unpublish_week(1::smallint, '2026-12-14')$$, 'Employé : ne peut pas annuler');
reset role;
select dispatch_notification_events();
select t.eq(t.sys_count($$select * from outbox where recipient_id = t.p('E1')$$), 0, 'Employé : pas prévenu avant validation');
select t.ok((select count(*) > 0 from outbox where recipient_id = t.p('G')), 'Gérant : prévenu de la modification à valider');
select t.as('G');
select publish_week(1::smallint, '2026-12-14');
reset role;
select t.ok((select bool_and(kind = 'continu') from published_shifts where person_id = t.p('E1') and day = '2026-12-14'), 'Après republication : la copie publiée est à jour');
select t.eq(t.sys_count($$select * from notification_events where kind = 'publication' and monday = '2026-12-14' and processed_at is null$$), 1,
  'Republication : seul E1 (changé) est prévenu');
select t.eq(t.sys_count($$select * from notification_events where kind = 'publication' and processed_at is null and person_id = t.p('E1')$$), 1, 'Avis de publication pour E1');
-- Modification par le gérant : elle attend aussi sa validation (14/12).
select t.as('G');
select save_day(t.p('E1'), '2026-12-14', '[{"kind":"midi","start":"11:00","end":"15:00","site":1}]');
reset role;
select dispatch_notification_events();
select t.ok((select start_time <> '11:00' from published_shifts where person_id = t.p('E1') and day = '2026-12-14'), 'Gérant : sa modification n''est pas encore visible par l''employé');
select t.ok((select status = 'soumise' from weeks where site_id = 1 and monday = '2026-12-14'), 'Gérant : la semaine attend sa validation');
select t.eq(t.sys_count($$select * from outbox o join notification_events e on e.id = o.event_id where e.kind = 'modification' and e.processed_at > now() - interval '1 second' and o.recipient_id <> t.p('G')$$), 0, 'Gérant : personne n''est prévenu avant sa validation');
select t.as('G');
select publish_week(1::smallint, '2026-12-14');
reset role;
select t.ok((select start_time = '11:00' from published_shifts where person_id = t.p('E1') and day = '2026-12-14'), 'Après validation : l''employé voit la modification');
rollback;
