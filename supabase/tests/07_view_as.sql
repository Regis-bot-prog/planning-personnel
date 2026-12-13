\echo '--- Voir comme'
begin;
select t.as('G');
select t.eq((select jsonb_array_length(view_as(t.p('E1'), '2026-12-14') -> 'shifts')), 1,
  'Voir comme E1 : seulement son service publié (comme lui)');
select t.eq((select jsonb_array_length(view_as(t.p('E1'), '2026-12-14') -> 'people')), 1, 'Voir comme E1 : sa seule fiche');
select t.ok((select view_as(t.p('E1'), '2026-12-14') -> 'me' ->> 'full_name') = 'E1 Centre', 'Voir comme E1 : profil de E1');
select t.ok(private.is_gerant(), 'Voir comme : le gérant retrouve son identité ensuite');
select t.eq((select jsonb_array_length(view_as(t.p('R1'), '2026-12-21') -> 'shifts')), 0,
  'Voir comme Resp Centre : ne voit pas E3 la semaine où il ne vient pas');
select t.eq((select jsonb_array_length(view_as(t.p('R1'), '2026-12-14') -> 'shifts')), 6,
  'Voir comme Resp Centre : ses employés et E3 qui vient chez lui');
select t.as('R1');
select t.eq(t.count($$select * from shifts where day between '2026-12-14' and '2026-12-20'$$), 6, '… identique à ce que voit vraiment le responsable');
select t.throws($$select view_as(t.p('E1'), '2026-12-14')$$, 'Voir comme : réservé au gérant');
rollback;
