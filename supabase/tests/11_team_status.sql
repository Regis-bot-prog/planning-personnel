\echo '--- Suivi des invitations'
begin;
reset role;
insert into auth.users (id, last_sign_in_at)
  select auth_user_id, now() - interval '1 day' from people where full_name = 'E1 Centre' and auth_user_id is not null;
select t.as('G');
select t.ok((select count(*) > 0 from team_status()), 'Gérant : voit le suivi des invitations');
select t.ok((select bool_or(last_sign_in_at is not null) from team_status()), 'Gérant : voit la dernière connexion');
select t.as('E1');
select t.throws($$select * from team_status()$$, 'Employé : suivi refusé');
select t.as('R1');
select t.throws($$select * from team_status()$$, 'Resp : suivi refusé');
reset role;
rollback;
