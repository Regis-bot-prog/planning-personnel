-- Relie automatiquement un compte de connexion à la fiche de la personne (même e-mail
-- ou même téléphone) dès que ce compte est confirmé. Sert notamment au premier gérant,
-- créé depuis le tableau de bord Supabase avant que l'écran « Équipe et droits » existe.
create function private.link_auth_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.email_confirmed_at is not null or new.phone_confirmed_at is not null then
    update public.people p
       set auth_user_id = new.id
     where p.auth_user_id is null and p.active
       and ((new.email is not null and lower(p.email) = lower(new.email))
            or (new.phone is not null and p.phone = '+' || ltrim(new.phone, '+')));
  end if;
  return new;
end $$;

do $$
begin
  if exists (select 1 from information_schema.tables where table_schema = 'auth' and table_name = 'users') then
    create trigger link_people_on_confirm
      after insert or update of email_confirmed_at, phone_confirmed_at on auth.users
      for each row execute function private.link_auth_user();
  end if;
end $$;
