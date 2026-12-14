-- Dernière activité : la date de connexion de Supabase ne change qu'à une nouvelle
-- connexion par code ; l'application, restée connectée, note ici chaque ouverture.
alter table public.people add column last_seen_at timestamptz;

create function public.touch_seen() returns void
language sql security definer set search_path = '' as $$
  update public.people set last_seen_at = now()
   where id = private.my_person_id()
     and (last_seen_at is null or last_seen_at < now() - interval '5 minutes');
$$;
revoke all on function public.touch_seen() from public, anon;
grant execute on function public.touch_seen() to authenticated;

create or replace function public.team_status()
returns table (person_id uuid, last_sign_in_at timestamptz, alerts boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (private.is_gerant() or private.is_assistant()) then
    raise exception 'Action non autorisée' using errcode = '42501';
  end if;
  return query
    select p.id,
           -- greatest ignore les valeurs vides
           greatest(u.last_sign_in_at, p.last_seen_at),
           exists (select 1 from public.push_subscriptions s where s.person_id = p.id)
    from public.people p
    left join auth.users u on u.id = p.auth_user_id
    where p.auth_user_id is not null
      and (private.is_gerant() or public.can_manage_person(p.id) or p.id = private.my_person_id());
end $$;
