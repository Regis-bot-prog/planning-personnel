-- Tests des règles d'accès : critères d'acceptation de la section 9 du cahier des charges.
create table t.ids (k text primary key, person uuid, auth uuid);
insert into t.ids select k, ('10000000-0000-0000-0000-0000000000' || n)::uuid, ('a0000000-0000-0000-0000-0000000000' || n)::uuid
from (values ('G','01'),('R1','02'),('R2','03'),('E1','11'),('E2','12'),('E3','13'),('E4','14')) v(k, n);
grant select on t.ids to authenticated;
create function t.p(k text) returns uuid language sql stable as $$ select person from t.ids where ids.k = p.k $$;
create function t.as(k text) returns void language sql as $$ select t.login((select auth from t.ids where ids.k = "as".k)) $$;
grant execute on all functions in schema t to authenticated;

\echo '--- Employé'
begin;
select t.as('E1');
select t.eq(t.count($$select * from shifts where person_id = t.p('E1')$$), 1,
  'Employé : voit son service publié (Centre), pas celui de la Gare encore en brouillon');
select t.eq(t.count($$select * from shifts where person_id <> t.p('E1')$$), 0,
  'Employé : ne voit aucun service d''un collègue');
select t.eq(t.count($$select id from people$$), 1, 'Employé : ne voit que sa propre fiche');
select t.throws($$select email from people$$, 'Employé : ne peut pas lire les e-mails');
select t.throws($$insert into shifts (person_id, day, slot, kind, start_time, end_time, site_id)
  values (t.p('E1'), '2026-12-18', 1, 'midi', '11:30', '15:00', 1)$$, 'Employé : ne peut pas créer de service');
select t.eq(t.affected($$update shifts set start_time = '10:00' where person_id = t.p('E1')$$), 0,
  'Employé : ne peut pas modifier son service');
select t.eq(t.affected($$delete from shifts$$), 0, 'Employé : ne peut rien supprimer');
select t.eq(t.affected($$update people set weekly_base = 10$$), 0, 'Employé : ne peut pas changer sa base');
select t.eq(t.count($$select * from audit_log$$), 0, 'Employé : ne voit pas l''historique');
select t.throws($$select * from notification_events$$, 'Employé : ne voit pas la file de notifications');
select t.throws($$select publish_week(1::smallint, '2026-12-21')$$, 'Employé : ne peut pas publier');
select t.throws($$select submit_week(1::smallint, '2026-12-21')$$, 'Employé : ne peut pas soumettre');
select t.throws($$select * from admin_people()$$, 'Employé : pas d''accès à la liste des comptes');
rollback;

\echo '--- Responsable Centre-ville (modification)'
begin;
select t.as('R1');
select t.eq(t.count($$select * from shifts where person_id = t.p('E1')$$), 2,
  'Resp : voit tout le planning de son employé, y compris à la Gare');
select t.eq(t.count($$select * from shifts where person_id = t.p('E3') and day between '2026-12-14' and '2026-12-20'$$), 3,
  'Resp : voit la semaine complète d''un employé de la Gare qui travaille chez lui');
select t.eq(t.count($$select * from shifts where person_id = t.p('E3') and day between '2026-12-21' and '2026-12-27'$$), 0,
  'Resp : ne voit pas cet employé une semaine où il ne travaille pas chez lui');
select t.eq(t.count($$select * from shifts where person_id = t.p('E4')$$), 0,
  'Resp : ne voit pas un employé d''un autre point de vente qui ne vient pas chez lui');
select t.eq(t.count($$select id from people where id = t.p('E4')$$), 0, 'Resp : ne voit pas la fiche de cet employé');
select t.eq(t.count($$select id from people where id in (t.p('E1'), t.p('E2'), t.p('E3'))$$), 3,
  'Resp : voit les fiches de ses employés et des employés venant chez lui');
select t.eq(t.affected($$update shifts set end_time = '23:30' where id = '20000000-0000-0000-0000-000000000005'$$), 1,
  'Resp : modifie le service de l''employé de la Gare qui a lieu chez lui');
select t.eq(t.affected($$update shifts set end_time = '15:30' where id = '20000000-0000-0000-0000-000000000004'$$), 0,
  'Resp : ne modifie pas un service de la Gare');
select t.eq(t.affected($$delete from shifts where id = '20000000-0000-0000-0000-000000000004'$$), 0,
  'Resp : ne supprime pas un service de la Gare');
select t.eq(t.affected($$delete from shifts where id = '20000000-0000-0000-0000-000000000002'$$), 0,
  'Resp : ne supprime pas le service de son propre employé fait à la Gare');
select t.throws($$update shifts set site_id = 2 where id = '20000000-0000-0000-0000-000000000005'$$,
  'Resp : ne peut pas déplacer un service vers un autre point de vente');
select t.throws($$insert into shifts (person_id, day, slot, kind, start_time, end_time, site_id)
  values (t.p('E3'), '2026-12-14', 2, 'soir', '18:30', '23:00', 1)$$,
  'Resp : ne place pas l''employé de la Gare un jour où il travaille à la Gare');
select t.throws($$insert into shifts (person_id, day, slot, kind, start_time, end_time, site_id)
  values (t.p('E3'), '2026-12-17', 1, 'soir', '18:30', '23:00', 1)$$,
  'Resp : ne place pas l''employé de la Gare un jour de congé');
select t.lives($$insert into shifts (person_id, day, slot, kind, start_time, end_time, site_id)
  values (t.p('E3'), '2026-12-18', 1, 'soir', '18:30', '23:00', 1)$$,
  'Resp : place l''employé de la Gare un jour libre chez lui');
select t.lives($$insert into shifts (person_id, day, slot, kind, start_time, end_time, site_id)
  values (t.p('E4'), '2026-12-15', 1, 'midi', '11:30', '15:00', 1)$$,
  'Resp : place un employé de l''Université un jour libre chez lui');
select t.throws($$insert into shifts (person_id, day, slot, kind, start_time, end_time, site_id)
  values (t.p('E1'), '2026-12-18', 1, 'midi', '11:30', '15:00', 2)$$,
  'Resp : ne crée pas de service dans un autre point de vente');
select t.lives($$insert into shifts (person_id, day, slot, kind) values (t.p('E2'), '2026-12-18', 1, 'conge')$$,
  'Resp : pose un congé à son employé');
select t.throws($$insert into shifts (person_id, day, slot, kind) values (t.p('E3'), '2026-12-19', 1, 'conge')$$,
  'Resp : ne pose pas de congé à un employé d''un autre point de vente');
select t.eq(t.affected($$update people set weekly_base = 10$$), 0, 'Resp : ne modifie aucune fiche');
select t.throws($$insert into people (full_name, home_site) values ('Nouveau', 1)$$, 'Resp : ne crée pas de compte');
select t.eq(t.count($$select * from audit_log$$), 0, 'Resp : ne voit pas l''historique');
select t.throws($$select publish_week(1::smallint, '2026-12-21')$$, 'Resp : ne peut pas publier');
select t.lives($$select submit_week(1::smallint, '2026-12-21')$$, 'Resp : soumet la semaine de son point de vente');
select t.throws($$select submit_week(2::smallint, '2026-12-21')$$, 'Resp : ne soumet pas la semaine d''un autre point de vente');
rollback;

\echo '--- Responsable Gare (lecture seule)'
begin;
select t.as('R2');
select t.eq(t.count($$select * from shifts where person_id = t.p('E3')$$), 4, 'Resp lecture : voit son employé');
select t.eq(t.count($$select * from shifts where person_id = t.p('E1') and day between '2026-12-14' and '2026-12-20'$$), 2,
  'Resp lecture : voit la semaine d''un employé du Centre qui vient à la Gare');
select t.eq(t.count($$select * from shifts where person_id = t.p('E2')$$), 0,
  'Resp lecture : ne voit pas un employé du Centre qui ne vient pas');
select t.eq(t.affected($$update shifts set end_time = '15:30' where id = '20000000-0000-0000-0000-000000000004'$$), 0,
  'Resp lecture : ne modifie aucun service, même de son point de vente');
select t.eq(t.affected($$delete from shifts$$), 0, 'Resp lecture : ne supprime aucun service');
select t.throws($$insert into shifts (person_id, day, slot, kind, start_time, end_time, site_id)
  values (t.p('E3'), '2026-12-18', 1, 'midi', '11:30', '15:00', 2)$$, 'Resp lecture : ne crée aucun service');
select t.throws($$select save_day(t.p('E3'), '2026-12-18', '[{"kind":"midi","start":"11:30","end":"15:00","site":2}]')$$,
  'Resp lecture : ne passe pas par save_day non plus');
select t.throws($$select submit_week(2::smallint, '2026-12-21')$$, 'Resp lecture : ne soumet pas');
rollback;

\echo '--- Retrait des droits'
begin;
update people set manager_level = 'lecture' where id = t.p('R1');
select t.as('R1');
select t.eq(t.affected($$update shifts set end_time = '23:30' where id = '20000000-0000-0000-0000-000000000005'$$), 0,
  'Passage en lecture seule : effet immédiat');
reset role;
update people set active = false where id = t.p('R1');
select t.as('R1');
select t.eq(t.count($$select * from shifts$$), 0, 'Accès retiré : le responsable ne voit plus rien, immédiatement');
select t.eq(t.count($$select id from people$$), 0, 'Accès retiré : plus aucune fiche visible');
rollback;

\echo '--- Gérant, publication et notifications'
begin;
select t.as('G');
select t.eq(t.count($$select * from shifts$$), 9, 'Gérant : voit tous les services');
select t.eq(t.count($$select * from admin_people() where email is not null$$), 1, 'Gérant : lit les coordonnées');
select t.lives($$select publish_week(2::smallint, '2026-12-14')$$, 'Gérant : publie la semaine de la Gare');
select t.eq(t.sys_count($$select * from notification_events where kind = 'publication' and site_ids = '{2}'$$), 2,
  'Publication : un avis pour chaque employé ayant un service à la Gare (E1, E3)');
select t.lives($$update shifts set end_time = '15:30' where id = '20000000-0000-0000-0000-000000000003'$$,
  'Gérant : modifie une semaine publiée');
select t.eq(t.sys_count($$select * from notification_events where kind = 'modification' and person_id = t.p('E2')$$), 1,
  'Modification d''une semaine publiée : avis à envoyer');
select t.lives($$insert into shifts (person_id, day, slot, kind, start_time, end_time, site_id)
  values (t.p('E4'), '2026-12-28', 1, 'midi', '11:30', '15:00', 3)$$, 'Gérant : prépare une semaine non publiée');
select t.eq(t.sys_count($$select * from notification_events where kind = 'modification' and person_id = t.p('E4')$$), 0,
  'Brouillon : aucun avis envoyé aux employés');
select t.ok((select actor_role = 'gerant' and action = 'update' from audit_log
             where entity = 'shift' and person_id = t.p('E2') order by id desc limit 1),
  'Historique : indique que le gérant a modifié le service');
select t.throws($$update people set active = false where id = t.p('G')$$, 'Il reste toujours un gérant actif');
select t.ok((select status = 'soumise' from weeks where site_id = 1 and monday = '2026-12-14'), 'Gérant : sa modification attend sa validation');
select publish_week(1::smallint, '2026-12-14');
reset role;
select t.as('E1');
select t.eq(t.count($$select * from shifts where person_id = t.p('E1')$$), 2,
  'Après publication de la Gare, l''employé voit aussi son service à la Gare');
rollback;

\echo '--- Responsable sur semaine publiée : historique et avis'
begin;
select t.as('R1');
select save_day(t.p('E1'), '2026-12-14', '[{"kind":"continu","start":"09:00","end":"17:00","site":1}]');
reset role;
select t.ok((select actor_role = 'responsable' from audit_log where entity = 'shift' and person_id = t.p('E1') order by id desc limit 1),
  'Historique : indique que c''est un responsable qui a modifié');
select t.eq(t.sys_count($$select * from notification_events where kind = 'modification' and person_id = t.p('E1')$$), 2,
  'Avis créés pour la modification directe sur semaine publiée');
rollback;

\echo '--- Contrôles d''une journée'
begin;
select t.as('G');
select t.throws($$insert into shifts (person_id, day, slot, kind) values (t.p('E1'), '2026-12-14', 2, 'conge')$$,
  'Un congé ne se combine pas avec un service');
select t.throws($$insert into shifts (person_id, day, slot, kind, start_time, end_time, site_id)
  values (t.p('E1'), '2026-12-14', 2, 'soir', '14:00', '20:00', 1)$$, 'Deux services qui se chevauchent sont refusés');
select t.lives($$insert into shifts (person_id, day, slot, kind, start_time, end_time, site_id)
  values (t.p('E1'), '2026-12-14', 2, 'soir', '22:00', '02:00', 2)$$, 'Service passant minuit accepté après un midi');
select t.throws($$select save_day(t.p('E2'), '2026-12-19', '[{"kind":"midi","start":"11:30","end":"15:00","site":1},{"kind":"soir","start":"18:30","end":"23:00","site":1},{"kind":"soir","start":"23:30","end":"23:45","site":1}]')$$,
  'Trois services dans la journée sont refusés');
select t.eq(t.count($$select * from save_day(t.p('E2'), '2026-12-19', '[{"kind":"soir","start":"18:30","end":"23:00","site":2},{"kind":"midi","start":"11:30","end":"15:00","site":1}]')$$), 2,
  'Coupure dans deux points de vente enregistrée');
select t.throws($$insert into shifts (person_id, day, slot, kind, start_time, end_time, site_id)
  values (t.p('E2'), '2026-12-20', 1, 'midi', '11:30', '11:30', 1)$$, 'Début et fin identiques refusés');
rollback;

\echo '--- Retrait d''un employé'
begin;
select t.as('G');
select remove_person(t.p('E2'));
select t.eq(t.count($$select * from shifts where person_id = t.p('E2') and day > current_date$$), 0, 'Retrait : services à venir supprimés');
select t.ok(t.count($$select * from shifts where person_id = t.p('E2')$$) >= 1, 'Retrait : passé conservé');
reset role;
select t.as('E2');
select t.eq(t.count($$select * from shifts$$), 0, 'Retrait : l''employé n''accède plus à rien, immédiatement');
rollback;

\echo '--- Anonyme'
begin;
set local role anon;
select t.throws($$select * from shifts$$, 'Sans connexion : aucun accès');
rollback;

\echo '--- Profil'
begin;
select t.as('E1');
select t.ok((select full_name = 'E1 Centre' and email = 'e1@example.com' from me()), 'me() : renvoie son propre profil avec son e-mail');
reset role;
select t.as('R1');
select t.ok((select role = 'responsable' and home_site = 1 and manager_level = 'modification' from me()), 'me() : rôle et niveau du responsable');
rollback;
begin;
select t.login('b0000000-0000-0000-0000-000000000000');
select t.eq(t.count($$select * from me()$$), 0, 'me() : compte sans fiche, aucun profil');
select t.eq(t.count($$select * from shifts$$), 0, 'Compte sans fiche : aucun service visible');
rollback;
