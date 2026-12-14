-- Assistant de direction : établissements Centre-ville (1) et Université (3).
\echo '--- Assistant de direction'
insert into public.people (id, auth_user_id, full_name, role, home_site, managed_sites, weekly_base) values
 ('10000000-0000-0000-0000-000000000015','a0000000-0000-0000-0000-000000000015','Assistant','assistant',1,'{1,3}',35);
insert into t.ids values ('A','10000000-0000-0000-0000-000000000015','a0000000-0000-0000-0000-000000000015');

begin;
select t.throws($$insert into people (full_name, role, home_site, weekly_base) values ('X', 'assistant', 1, 35)$$,
  'Assistant : au moins un établissement attribué');
select t.as('A');
select t.eq(t.count($$select * from shifts where person_id = t.p('E4')$$), 1, 'Assistant : voit le planning d''Université');
select t.eq(t.count($$select * from shifts where person_id = t.p('E1')$$), 2, 'Assistant : voit le planning de Centre-ville');
select t.eq(t.count($$select * from shifts where person_id = t.p('E3') and day >= '2026-12-21'$$), 0,
  'Assistant : ne voit pas un employé de la Gare qui ne vient pas chez lui');
select t.lives($$insert into shifts (person_id, day, slot, kind, start_time, end_time, site_id)
  values (t.p('E4'), '2026-12-18', 1, 'midi', '11:30', '15:00', 3)$$, 'Assistant : place un employé à Université');
select t.throws($$insert into shifts (person_id, day, slot, kind, start_time, end_time, site_id)
  values (t.p('E3'), '2026-12-19', 1, 'midi', '11:30', '15:00', 2)$$, 'Assistant : rien à la Gare');
select t.lives($$select submit_week(3::smallint, '2026-12-21')$$, 'Assistant : soumet Université');
select t.throws($$select submit_week(2::smallint, '2026-12-21')$$, 'Assistant : ne soumet pas la Gare');
select t.throws($$select publish_week(1::smallint, '2026-12-21')$$, 'Assistant : ne publie pas');
select t.eq(t.count($$select * from admin_people()$$), 5, 'Équipe : employés et responsables de ses établissements, et lui-même');
select t.eq(t.count($$select * from admin_people() where full_name in ('E3 Gare', 'Gérant', 'Resp Gare')$$), 0,
  'Équipe : rien de la Gare ni le gérant');
select t.lives($$with x as (insert into people (full_name, role, home_site, weekly_base) values ('Nouvel employé', 'employe', 3, 20) returning id) select * from x$$,
  'Assistant : ajoute un employé à Université');
select t.throws($$insert into people (full_name, role, home_site, weekly_base) values ('Autre', 'employe', 2, 20)$$,
  'Assistant : n''ajoute personne à la Gare');
select t.throws($$insert into people (full_name, role, home_site, manager_level, weekly_base) values ('Resp', 'responsable', 3, 'lecture', 20)$$,
  'Assistant : ne crée pas de responsable');
select t.eq(t.affected($$update people set weekly_base = 25 where id = t.p('E4')$$), 1, 'Assistant : modifie un employé de ses établissements');
select t.eq(t.affected($$update people set weekly_base = 25 where id = t.p('R1')$$), 0, 'Assistant : ne modifie pas un responsable');
select t.eq(t.affected($$update people set weekly_base = 25 where id = t.p('E3')$$), 0, 'Assistant : ne modifie pas un employé de la Gare');
select t.throws($$update people set role = 'responsable', manager_level = 'modification' where id = t.p('E4')$$, 'Assistant : ne donne pas de droits');
select t.throws($$update people set home_site = 2 where id = t.p('E4')$$, 'Assistant : ne déplace pas un employé hors de ses établissements');
select t.ok(not can_manage_person(t.p('R1')), 'Assistant : ne gère pas le compte d''un responsable');
select t.throws($$select remove_person(t.p('E3'))$$, 'Assistant : ne retire pas un employé de la Gare');
select t.lives($$select remove_person(t.p('E4'))$$, 'Assistant : retire un employé de ses établissements');
rollback;

\echo '--- Journal de bord'
begin;
select t.as('A');
select t.lives($$insert into journal (person_id, day, body) values (t.p('A'), (now() at time zone 'Europe/Paris')::date, 'Visite Houdain, inventaire')$$,
  'Journal : l''assistant écrit sa note du jour');
select t.lives($$insert into journal (person_id, day, body) values (t.p('A'), (now() at time zone 'Europe/Paris')::date - 1, 'Hier')$$,
  'Journal : et celle de la veille');
select t.throws($$insert into journal (person_id, day, body) values (t.p('A'), (now() at time zone 'Europe/Paris')::date - 3, 'Vieux')$$,
  'Journal : pas plus ancien que la veille');
reset role;
insert into journal (person_id, day, body) values (t.p('A'), (now() at time zone 'Europe/Paris')::date - 5, 'Ancien');
select t.as('A');
select t.eq(t.affected($$update journal set body = 'modifié' where day < (now() at time zone 'Europe/Paris')::date - 1$$), 0,
  'Journal : une note ancienne est figée');
select t.eq(t.count($$select * from journal$$), 3, 'Journal : l''assistant relit ses notes');
select t.as('G');
select t.eq(t.count($$select * from journal$$), 3, 'Journal : le gérant lit tout');
select t.throws($$insert into journal (person_id, day, body) values (t.p('G'), (now() at time zone 'Europe/Paris')::date, 'x')$$,
  'Journal : le gérant n''écrit pas à la place de l''assistant');
select t.as('R1');
select t.eq(t.count($$select * from journal$$), 0, 'Journal : invisible pour un responsable');
select t.as('E1');
select t.eq(t.count($$select * from journal$$), 0, 'Journal : invisible pour un employé');
rollback;

\echo '--- Avis à l''assistant'
begin;
select t.as('G');
reset role;
insert into weeks (site_id, monday, status) values (3, '2026-12-14', 'publiee') on conflict (site_id, monday) do update set status = 'publiee';
select t.as('G');
select save_day(t.p('E4'), '2026-12-16', '[{"kind":"soir","start":"18:30","end":"23:00","site":3}]'::jsonb);
reset role;
select dispatch_notification_events();
select t.ok(not exists (select 1 from outbox where recipient_id = t.p('A')), 'Avis : rien n''est envoyé tant que le gérant n''a pas validé sa modification');
rollback;
