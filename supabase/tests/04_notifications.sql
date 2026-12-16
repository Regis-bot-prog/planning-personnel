\echo '--- Répartition des avis'
begin;
select t.as('G');
select publish_week(2::smallint, '2026-12-14');
reset role;
select t.as('R1');
select save_day(t.p('E3'), '2026-12-16', '[{"kind":"soir","start":"19:00","end":"23:00","site":1}]');
reset role;
select dispatch_notification_events();
select t.eq(t.sys_count($$select * from outbox where immediate and recipient_id in (select person from t.ids where k in ('E1','E3'))$$), 2,
  'Publication : un avis immédiat pour E1 et E3');
select t.eq(t.sys_count($$select distinct recipient_id from outbox where not immediate$$), 1,
  'Modification par le resp. Centre de E3 : seul le gérant est prévenu avant validation (ni E3, ni le resp. Gare, ni l''auteur)');
select t.eq(t.sys_count($$select * from outbox where recipient_id = t.p('R1')$$), 0, 'L''auteur n''est pas prévenu de son propre changement');
select t.eq(t.sys_count($$select * from notification_events where processed_at is null$$), 0, 'Événements marqués traités');
select t.eq(t.sys_count($$select * from ready_recipients('10 minutes')$$), 0, 'Immédiats : attendent 5 minutes sans nouvelle action (regroupement)');
select t.eq(t.sys_count($$select * from ready_recipients('10 minutes', '0 seconds')$$), 2, 'Immédiats prêts après leur court délai ; modifications en attente du délai normal');
select t.eq(t.sys_count($$select * from ready_recipients('0 seconds')$$), 3, 'Après le délai, tous les destinataires sont prêts (E1, E3 pour la publication, gérant)');
select t.as('E1');
select t.throws($$select * from outbox$$, 'Employé : pas d''accès à la boîte d''envoi');
select t.throws($$select dispatch_notification_events()$$, 'Employé : ne peut pas déclencher l''envoi');
select t.lives($$select save_push_subscription('https://push.example.com/abc', 'k', 'a')$$, 'Employé : enregistre son abonnement push');
select t.eq(t.count($$select * from push_subscriptions$$), 1, 'Employé : voit son abonnement');
reset role;
select t.as('E2');
select save_push_subscription('https://push.example.com/abc', 'k', 'a');
select t.eq(t.count($$select * from push_subscriptions$$), 1, 'Téléphone partagé : l''abonnement passe au dernier compte');
reset role;
select t.as('E1');
select t.eq(t.count($$select * from push_subscriptions$$), 0, 'L''ancien compte ne le voit plus');
rollback;
