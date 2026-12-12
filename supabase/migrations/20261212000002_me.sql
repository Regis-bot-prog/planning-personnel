-- Profil de la personne connectée (avec ses propres coordonnées).
create function public.me()
returns table (id uuid, full_name text, role public.app_role, home_site smallint,
               weekly_base numeric, manager_level public.manager_level, email text, phone text)
language sql stable security definer set search_path = '' as $$
  select p.id, p.full_name, p.role, p.home_site, p.weekly_base, p.manager_level, p.email, p.phone
  from public.people p
  where p.auth_user_id = auth.uid() and p.active
$$;
revoke all on function public.me() from public, anon;
grant execute on function public.me() to authenticated;
