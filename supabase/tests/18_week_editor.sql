\echo '--- Qui travaille sur la semaine'
begin;
select t.as('R1');
select save_day(t.p('E2'), '2027-03-01', '[{"kind":"midi","start":"11:30","end":"15:00","site":1}]');
reset role;
select t.ok((select last_editor_id = t.p('R1') and last_editor_role = 'responsable' and last_edit_at is not null
             from weeks where site_id = 1 and monday = '2027-03-01'), 'Responsable noté comme dernier à travailler sur la semaine');
select t.as('G');
select save_day(t.p('E2'), '2027-03-02', '[{"kind":"midi","start":"11:30","end":"15:00","site":1}]');
reset role;
select t.ok((select last_editor_id = t.p('G') and last_editor_role = 'gerant' from weeks where site_id = 1 and monday = '2027-03-01'), 'Puis le gérant');
rollback;
