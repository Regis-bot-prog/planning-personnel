-- Jeu d'essai. Semaine W = lundi 14/12/2026, W2 = lundi 21/12/2026.
-- Points de vente : 1 Centre-ville, 2 Gare, 3 Université.
insert into public.people (id, auth_user_id, full_name, role, home_site, manager_level, weekly_base) values
 ('10000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','Gérant',      'gerant',      null, null, 39),
 ('10000000-0000-0000-0000-000000000002','a0000000-0000-0000-0000-000000000002','Resp Centre', 'responsable', 1, 'modification', 35),
 ('10000000-0000-0000-0000-000000000003','a0000000-0000-0000-0000-000000000003','Resp Gare',   'responsable', 2, 'lecture', 35),
 ('10000000-0000-0000-0000-000000000011','a0000000-0000-0000-0000-000000000011','E1 Centre',   'employe', 1, null, 35),
 ('10000000-0000-0000-0000-000000000012','a0000000-0000-0000-0000-000000000012','E2 Centre',   'employe', 1, null, 30),
 ('10000000-0000-0000-0000-000000000013','a0000000-0000-0000-0000-000000000013','E3 Gare',     'employe', 2, null, 35),
 ('10000000-0000-0000-0000-000000000014','a0000000-0000-0000-0000-000000000014','E4 Univ',     'employe', 3, null, 24);

update public.people set email = 'e1@example.com' where full_name = 'E1 Centre';

insert into public.shifts (id, person_id, day, slot, kind, start_time, end_time, site_id) values
 -- E1 : lundi midi Centre, mardi soir Gare
 ('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000011','2026-12-14',1,'midi','11:30','15:00',1),
 ('20000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000011','2026-12-15',1,'soir','18:30','23:00',2),
 -- E2 : lundi midi Centre ; un service passé (07/12)
 ('20000000-0000-0000-0000-000000000003','10000000-0000-0000-0000-000000000012','2026-12-14',1,'midi','11:30','15:00',1),
 ('20000000-0000-0000-0000-000000000009','10000000-0000-0000-0000-000000000012','2026-12-07',1,'midi','11:30','15:00',1),
 -- E3 (Gare) : lundi midi Gare, mercredi soir Centre, jeudi congé ; W2 lundi midi Gare
 ('20000000-0000-0000-0000-000000000004','10000000-0000-0000-0000-000000000013','2026-12-14',1,'midi','11:30','15:00',2),
 ('20000000-0000-0000-0000-000000000005','10000000-0000-0000-0000-000000000013','2026-12-16',1,'soir','18:30','23:00',1),
 ('20000000-0000-0000-0000-000000000006','10000000-0000-0000-0000-000000000013','2026-12-17',1,'conge',null,null,null),
 ('20000000-0000-0000-0000-000000000007','10000000-0000-0000-0000-000000000013','2026-12-21',1,'midi','11:30','15:00',2),
 -- E4 (Université) : lundi midi Université
 ('20000000-0000-0000-0000-000000000008','10000000-0000-0000-0000-000000000014','2026-12-14',1,'midi','11:30','15:00',3);

-- Centre-ville publiée pour W, Gare encore en brouillon.
insert into public.weeks (site_id, monday, status, published_at) values (1,'2026-12-14','publiee', now()), (2,'2026-12-14','brouillon', null);
-- Copie publiée correspondante (ce que voient les employés).
insert into public.published_shifts (id, person_id, day, slot, kind, start_time, end_time, site_id, pub_site)
select s.id, s.person_id, s.day, s.slot, s.kind, s.start_time, s.end_time, s.site_id, coalesce(s.site_id, p.home_site)
from public.shifts s join public.people p on p.id = s.person_id
where coalesce(s.site_id, p.home_site) = 1 and s.day between '2026-12-14' and '2026-12-20';
delete from public.audit_log;
delete from public.notification_events;
