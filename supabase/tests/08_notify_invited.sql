\echo '--- Avis réservés aux personnes invitées'
begin;
-- E1 n'a pas encore été invité : pas de compte lié.
update public.people set auth_user_id = null where id = t.p('E1');
select t.as('G');
select publish_week(2::smallint, '2026-12-14');
reset role;
select dispatch_notification_events();
select t.eq(t.sys_count($$select * from outbox where recipient_id = t.p('E1')$$), 0, 'Publication : rien pour une fiche pas encore invitée');
select t.eq(t.sys_count($$select * from outbox where recipient_id = t.p('E3')$$), 1, 'Publication : la personne invitée est prévenue');
rollback;
