-- Cycle S1 à S4 : le gérant choisit, semaine par semaine et par point de vente, s'il
-- est montré au personnel (Régis, 15/12/2026). Le gérant le voit toujours.
alter table public.weeks add column hide_cycle boolean not null default false;

create function public.set_week_cycle(p_site smallint, p_monday date, p_show boolean)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_gerant() then
    raise exception 'Seul le gérant peut choisir l''affichage du cycle' using errcode = '42501';
  end if;
  if extract(isodow from p_monday) <> 1 then
    raise exception 'La date doit être un lundi' using errcode = 'P0001';
  end if;
  insert into public.weeks (site_id, monday, hide_cycle) values (p_site, p_monday, not p_show)
  on conflict (site_id, monday) do update set hide_cycle = excluded.hide_cycle;
end $$;
revoke all on function public.set_week_cycle(smallint, date, boolean) from public, anon;
grant execute on function public.set_week_cycle(smallint, date, boolean) to authenticated;

create or replace function public.view_as(p_person uuid, p_monday date)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  target uuid;
  old_sub text := current_setting('request.jwt.claim.sub', true);
  old_claims text := current_setting('request.jwt.claims', true);
  result jsonb;
begin
  if not private.is_gerant() then
    raise exception 'Action non autorisée' using errcode = '42501';
  end if;
  select p.auth_user_id into target from public.people p where p.id = p_person and p.active;
  if target is null then
    raise exception 'Cette personne n''a pas encore été invitée : son accès n''existe pas encore.' using errcode = 'P0001';
  end if;

  perform set_config('request.jwt.claim.sub', target::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', target, 'role', 'authenticated')::text, true);

  -- Mêmes conditions que les règles d'accès (people_read, people_read_managed, shifts_read, weeks_read).
  select jsonb_build_object(
    'me', (select to_jsonb(m) from (
             select p.id, p.full_name, p.role, p.home_site, p.weekly_base, p.manager_level, p.email, p.phone, p.managed_sites
             from public.people p where p.auth_user_id = target and p.active) m),
    'people', coalesce((select jsonb_agg(to_jsonb(x) order by x.full_name) from (
             select p.id, p.full_name, p.role, p.home_site, p.second_site, p.weekly_base, p.active
             from public.people p
             where p.id = private.my_person_id()
                or private.resp_sees_person(p.id)
                or p.home_site = any (private.my_sites()) or p.second_site = any (private.my_sites())) x), '[]'),
    'shifts', coalesce((select jsonb_agg(to_jsonb(x) order by x.start_time nulls first) from (
             select s.id, s.person_id, s.day, s.slot, s.kind, s.start_time, s.end_time, s.site_id
             from public.shifts s
             where s.day between p_monday and p_monday + 6
               and ((s.person_id = private.my_person_id()
                     and private.is_published(coalesce(s.site_id, private.home_site(s.person_id)), private.week_of(s.day)))
                    or private.resp_sees_week(s.person_id, private.week_of(s.day)))) x), '[]'),
    'published', coalesce((select jsonb_agg(to_jsonb(x) order by x.start_time nulls first) from (
             select s.id, s.person_id, s.day, s.slot, s.kind, s.start_time, s.end_time, s.site_id
             from public.published_shifts s
             where s.day between p_monday and p_monday + 6 and s.person_id = private.my_person_id()) x), '[]'),
    'weeks', coalesce((select jsonb_agg(to_jsonb(w)) from (
             select w.site_id, w.monday, w.status, w.submitted_at, w.published_at, w.hide_cycle
             from public.weeks w where w.monday = p_monday and private.my_person_id() is not null) w), '[]'),
    'team', case when private.is_assistant() then coalesce((select jsonb_agg(to_jsonb(p) order by p.full_name)
             from public.people p
             where p.id = private.my_person_id()
                or (p.role in ('employe', 'responsable') and private.attached_any(p.id, private.my_sites()))), '[]') end
  ) into result;

  perform set_config('request.jwt.claim.sub', coalesce(old_sub, ''), true);
  perform set_config('request.jwt.claims', coalesce(old_claims, ''), true);
  return result;
end $$;
