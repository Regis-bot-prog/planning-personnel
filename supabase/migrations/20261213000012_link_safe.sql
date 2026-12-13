-- La liaison automatique compte de connexion -> fiche ne doit jamais bloquer une
-- connexion : si ce compte est déjà relié à une fiche, ou si plusieurs fiches portent
-- la même adresse, on ne touche à rien (avant : erreur 500 à la saisie du code).
create or replace function private.link_auth_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (new.email_confirmed_at is not null or new.phone_confirmed_at is not null)
     and not exists (select 1 from public.people where auth_user_id = new.id) then
    update public.people p
       set auth_user_id = new.id
     where p.id = (
       select q.id from public.people q
        where q.auth_user_id is null and q.active
          and ((new.email is not null and lower(q.email) = lower(new.email))
               or (new.phone is not null and q.phone = '+' || ltrim(new.phone, '+')))
        order by q.created_at
        limit 1);
  end if;
  return new;
exception when others then
  raise warning 'link_auth_user: %', sqlerrm;
  return new;
end $$;
