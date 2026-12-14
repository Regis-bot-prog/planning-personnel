-- Suivi des invitations : la personne s'est-elle connectée ? a-t-elle activé les alertes ?
-- Lisible par le gérant (tout le monde) et par l'assistant (les personnes qu'il gère).
create function public.team_status()
returns table (person_id uuid, last_sign_in_at timestamptz, alerts boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (private.is_gerant() or private.is_assistant()) then
    raise exception 'Action non autorisée' using errcode = '42501';
  end if;
  return query
    select p.id, u.last_sign_in_at,
           exists (select 1 from public.push_subscriptions s where s.person_id = p.id)
    from public.people p
    left join auth.users u on u.id = p.auth_user_id
    where p.auth_user_id is not null
      and (private.is_gerant() or public.can_manage_person(p.id) or p.id = private.my_person_id());
end $$;
revoke all on function public.team_status() from public, anon;
grant execute on function public.team_status() to authenticated;
