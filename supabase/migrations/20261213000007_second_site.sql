-- Employés rattachés à deux points de vente en permanence.
-- Une seule fiche (les heures se cumulent), un second point de vente facultatif.
-- Les deux responsables voient l'employé chaque semaine, chacun le place chez lui,
-- et chacun peut poser ses congés.

alter table public.people add column second_site smallint references public.sites (id);
alter table public.people add constraint people_second_site_check
  check (second_site is null or (role <> 'gerant' and home_site is not null and second_site <> home_site));

grant select (second_site) on public.people to authenticated;

-- La personne est-elle rattachée à ce point de vente (principal ou second) ?
create function private.attached(p_person uuid, p_site smallint) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_site is not null and exists (
    select 1 from public.people p
    where p.id = p_person and (p.home_site = p_site or p.second_site = p_site))
$$;

create or replace function private.resp_sees_week(p_person uuid, p_monday date) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.resp_site() is not null and (
    private.attached(p_person, private.resp_site())
    or exists (select 1 from public.shifts s
               where s.person_id = p_person
                 and s.day between p_monday and p_monday + 6
                 and s.site_id = private.resp_site())
  )
$$;

create or replace function private.resp_sees_person(p_person uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.resp_site() is not null and (
    p_person = private.my_person_id()
    or private.attached(p_person, private.resp_site())
    or exists (select 1 from public.shifts s
               where s.person_id = p_person and s.site_id = private.resp_site())
  )
$$;

create or replace function private.resp_may_edit(p_person uuid, p_kind public.shift_kind, p_site smallint) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.resp_can_write() and (
    p_site = private.resp_site()
    or (p_kind = 'conge' and private.attached(p_person, private.resp_site()))
  )
$$;

-- Employé d'ailleurs : pas un jour où il travaille dans l'un de ses points de
-- rattachement, ni un jour de congé.
create or replace function private.resp_may_place(p_person uuid, p_day date, p_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.attached(p_person, private.resp_site())
    or not exists (
      select 1 from public.shifts s
      where s.person_id = p_person and s.day = p_day and s.id <> p_id
        and (s.kind = 'conge' or private.attached(p_person, s.site_id))
    )
$$;

revoke all on function private.attached(uuid, smallint) from public;
grant execute on function private.attached(uuid, smallint) to authenticated;

-- Avis de modification : les responsables des deux points de rattachement sont prévenus.
create or replace function public.dispatch_notification_events()
returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  with ev as (
    update public.notification_events set processed_at = now()
    where processed_at is null
    returning *
  ), targets as (
    select e.id as event_id, e.person_id as recipient_id, true as immediate
      from ev e where e.kind = 'publication'
    union
    select e.id, e.person_id, false from ev e where e.kind = 'modification'
    union
    select e.id, r.id, false
      from ev e join public.people r
        on r.role = 'responsable' and r.active
       and (r.home_site = any (e.site_ids) or private.attached(e.person_id, r.home_site))
     where e.kind = 'modification'
    union
    select e.id, g.id, e.kind = 'soumission'
      from ev e join public.people g on g.role = 'gerant' and g.active
     where e.kind in ('modification', 'soumission')
  )
  insert into public.outbox (recipient_id, event_id, immediate)
  select t.recipient_id, t.event_id, bool_or(t.immediate)
  from targets t
  join ev e on e.id = t.event_id
  join public.people p on p.id = t.recipient_id and p.active
  where t.recipient_id is distinct from e.actor_id
  group by t.recipient_id, t.event_id
  on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
