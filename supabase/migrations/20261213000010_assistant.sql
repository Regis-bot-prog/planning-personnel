-- Assistant de direction : établissements attribués par le gérant, droits de
-- responsable « modification » sur ces établissements, gestion des employés de ces
-- établissements, et un journal de bord visible de lui et du gérant seulement.

alter table public.people add column managed_sites smallint[] not null default '{}';
alter table public.people add constraint people_managed_sites_check
  check ((role = 'assistant') = (cardinality(managed_sites) > 0));
grant select (managed_sites) on public.people to authenticated;

-- Établissements gérés par la personne connectée (responsable : le sien ; assistant : les siens).
create function private.my_sites() returns smallint[]
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case p.role when 'responsable' then array[p.home_site]
                       when 'assistant' then p.managed_sites end
    from public.people p where p.auth_user_id = auth.uid() and p.active), '{}')
$$;

create function private.is_assistant() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select p.role = 'assistant' from public.people p
                   where p.auth_user_id = auth.uid() and p.active), false)
$$;

create or replace function private.resp_can_write() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select (p.role = 'responsable' and p.manager_level = 'modification') or p.role = 'assistant'
                   from public.people p where p.auth_user_id = auth.uid() and p.active), false)
$$;

-- La personne est-elle rattachée à l'un de ces établissements ?
create function private.attached_any(p_person uuid, p_sites smallint[]) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.people p
                 where p.id = p_person and (p.home_site = any (p_sites) or p.second_site = any (p_sites)))
$$;

create or replace function private.resp_sees_week(p_person uuid, p_monday date) returns boolean
language sql stable security definer set search_path = '' as $$
  select cardinality(private.my_sites()) > 0 and (
    private.attached_any(p_person, private.my_sites())
    or exists (select 1 from public.shifts s
               where s.person_id = p_person
                 and s.day between p_monday and p_monday + 6
                 and s.site_id = any (private.my_sites()))
  )
$$;

create or replace function private.resp_sees_person(p_person uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select cardinality(private.my_sites()) > 0 and (
    p_person = private.my_person_id()
    or private.attached_any(p_person, private.my_sites())
    or exists (select 1 from public.shifts s
               where s.person_id = p_person and s.site_id = any (private.my_sites()))
  )
$$;

create or replace function private.resp_may_edit(p_person uuid, p_kind public.shift_kind, p_site smallint) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.resp_can_write() and (
    p_site = any (private.my_sites())
    or (p_kind = 'conge' and private.attached_any(p_person, private.my_sites()))
  )
$$;

create or replace function private.resp_may_place(p_person uuid, p_day date, p_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.attached_any(p_person, private.my_sites())
    or not exists (
      select 1 from public.shifts s
      where s.person_id = p_person and s.day = p_day and s.id <> p_id
        and (s.kind = 'conge' or private.attached(p_person, s.site_id))
    )
$$;

-- L'assistant gère les employés (pas les responsables ni les autres assistants)
-- rattachés à ses établissements.
create function private.assistant_manages(p_role public.app_role, p_home smallint, p_second smallint) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_assistant() and p_role = 'employe'
     and p_home = any (private.my_sites())
     and (p_second is null or p_second = any (private.my_sites()))
$$;

-- Lecture directe des fiches rattachées à ses établissements (nécessaire aussi pour
-- relire une fiche qu'on vient de créer).
create policy people_read_managed on public.people for select to authenticated
  using (home_site = any (private.my_sites()) or second_site = any (private.my_sites()));

create policy people_assistant_insert on public.people for insert to authenticated
  with check (private.assistant_manages(role, home_site, second_site));
create policy people_assistant_update on public.people for update to authenticated
  using (private.assistant_manages(role, home_site, second_site))
  with check (private.assistant_manages(role, home_site, second_site));

-- Ce que seul le gérant peut changer sur une fiche.
-- (pas en security definer : current_user est le rôle de l'appelant ; serveur et
-- administration passent.)
create function private.guard_people() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user <> 'authenticated' or private.is_gerant() then return new; end if;
  if tg_op = 'INSERT' then
    if new.auth_user_id is not null or not new.active or new.manager_level is not null or cardinality(new.managed_sites) > 0 then
      raise exception 'Action non autorisée' using errcode = '42501';
    end if;
  elsif new.auth_user_id is distinct from old.auth_user_id or new.active is distinct from old.active
     or new.manager_level is distinct from old.manager_level or new.managed_sites is distinct from old.managed_sites then
    raise exception 'Action non autorisée' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger people_guard before insert or update on public.people
for each row execute function private.guard_people();

-- La personne connectée peut-elle gérer le compte de cette personne (invitation, retrait) ?
create function public.can_manage_person(p_person uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_gerant() or exists (
    select 1 from public.people p where p.id = p_person
      and private.assistant_manages(p.role, p.home_site, p.second_site))
$$;
revoke all on function public.can_manage_person(uuid) from public, anon;
grant execute on function public.can_manage_person(uuid) to authenticated;

-- Liste « Équipe et droits » avec coordonnées : tout pour le gérant ; pour un assistant,
-- les employés et responsables rattachés à ses établissements (plus lui-même).
create or replace function public.admin_people()
returns setof public.people
language plpgsql stable security definer set search_path = '' as $$
begin
  if private.is_gerant() then
    return query select * from public.people order by full_name;
  elsif private.is_assistant() then
    return query select * from public.people p
      where p.id = private.my_person_id()
         or (p.role in ('employe', 'responsable') and private.attached_any(p.id, private.my_sites()))
      order by p.full_name;
  else
    raise exception 'Action non autorisée' using errcode = '42501';
  end if;
end $$;

create or replace function public.remove_person(p_person uuid)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.can_manage_person(p_person) then
    raise exception 'Action non autorisée' using errcode = '42501';
  end if;
  update public.people set active = false where id = p_person;
  delete from public.shifts where person_id = p_person and day >= (now() at time zone 'Europe/Paris')::date;
  delete from public.push_subscriptions where person_id = p_person;
end $$;

-- Réactivation (le gérant, ou l'assistant pour ses employés).
create function public.reactivate_person(p_person uuid)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.can_manage_person(p_person) then
    raise exception 'Action non autorisée' using errcode = '42501';
  end if;
  update public.people set active = true where id = p_person;
end $$;
revoke all on function public.reactivate_person(uuid) from public, anon;
grant execute on function public.reactivate_person(uuid) to authenticated;

create or replace function public.submit_week(p_site smallint, p_monday date)
returns public.weeks
language plpgsql security definer set search_path = '' as $$
declare
  w public.weeks;
begin
  if not (private.is_gerant() or (private.resp_can_write() and p_site = any (private.my_sites()))) then
    raise exception 'Action non autorisée' using errcode = '42501';
  end if;
  if private.is_published(p_site, p_monday) then
    raise exception 'Cette semaine est déjà publiée' using errcode = 'P0001';
  end if;
  insert into public.weeks (site_id, monday, status, submitted_by, submitted_at)
  values (p_site, p_monday, 'soumise', private.my_person_id(), now())
  on conflict (site_id, monday) do update
    set status = 'soumise', submitted_by = excluded.submitted_by, submitted_at = excluded.submitted_at
  returning * into w;
  insert into public.audit_log (actor_id, actor_role, entity, action, site_id, day)
  values (private.my_person_id(), private.my_role(), 'week', 'submit', p_site, p_monday);
  insert into public.notification_events (kind, person_id, site_ids, monday, actor_id)
  values ('soumission', null, array[p_site], p_monday, private.my_person_id());
  return w;
end $$;

drop function public.me();
create function public.me()
returns table (id uuid, full_name text, role public.app_role, home_site smallint,
               weekly_base numeric, manager_level public.manager_level, email text, phone text,
               managed_sites smallint[])
language sql stable security definer set search_path = '' as $$
  select p.id, p.full_name, p.role, p.home_site, p.weekly_base, p.manager_level, p.email, p.phone, p.managed_sites
  from public.people p
  where p.auth_user_id = auth.uid() and p.active
$$;
revoke all on function public.me() from public, anon;
grant execute on function public.me() to authenticated;

-- Journal de bord de l'assistant : une note par jour.
create table public.journal (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references public.people (id),
  day date not null,
  body text not null default '' check (length(body) <= 20000),
  updated_at timestamptz not null default now(),
  unique (person_id, day)
);
alter table public.journal enable row level security;
grant select, insert, update on public.journal to authenticated;
-- Lecture : le gérant et l'auteur.
create policy journal_read on public.journal for select to authenticated
  using (private.is_gerant() or person_id = private.my_person_id());
-- Écriture : l'assistant, pour lui-même, le jour même ou la veille.
create policy journal_write on public.journal for insert to authenticated
  with check (person_id = private.my_person_id() and private.is_assistant()
              and day between (now() at time zone 'Europe/Paris')::date - 1 and (now() at time zone 'Europe/Paris')::date);
create policy journal_update on public.journal for update to authenticated
  using (person_id = private.my_person_id() and private.is_assistant()
         and day between (now() at time zone 'Europe/Paris')::date - 1 and (now() at time zone 'Europe/Paris')::date)
  with check (person_id = private.my_person_id()
              and day between (now() at time zone 'Europe/Paris')::date - 1 and (now() at time zone 'Europe/Paris')::date);
create function private.journal_touch() returns trigger
language plpgsql as $$ begin new.updated_at := now(); return new; end $$;
create trigger journal_touch before update on public.journal for each row execute function private.journal_touch();

revoke all on all functions in schema private from public;
grant execute on all functions in schema private to authenticated;

-- Avis de modification : les assistants des établissements concernés sont prévenus.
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
        on r.active and (
           (r.role = 'responsable' and (r.home_site = any (e.site_ids) or private.attached(e.person_id, r.home_site)))
        or (r.role = 'assistant' and (r.managed_sites && e.site_ids or private.attached_any(e.person_id, r.managed_sites))))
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
