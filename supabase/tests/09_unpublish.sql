\echo '--- Annuler une publication'
begin;
select t.as('G');
select publish_week(2::smallint, '2026-12-21');
select t.lives($$select unpublish_week(2::smallint, '2026-12-21')$$, 'Gérant : annule la publication');
select t.ok((select status = 'brouillon' from weeks where site_id = 2 and monday = '2026-12-21'), 'Semaine repassée en brouillon');
select t.throws($$select unpublish_week(2::smallint, '2026-12-21')$$, 'Annuler une semaine non publiée : refusé');
reset role;
select t.eq(t.sys_count($$select * from outbox o join notification_events e on e.id = o.event_id where e.kind = 'publication' and e.monday = '2026-12-21' and o.sent_at is null$$), 0, 'Avis de publication en attente retirés');
select t.as('R1');
select t.throws($$select unpublish_week(1::smallint, '2026-12-14')$$, 'Resp : ne peut pas annuler une publication');
reset role;
rollback;
