-- Revalidation par le gérant (choix de Régis, 13/12/2026).
-- Les employés voient la dernière version PUBLIÉE de leur planning (copie figée).
-- Une modification faite par l'assistant ou un responsable sur une semaine déjà
-- publiée la fait passer « à valider » (statut soumise) : l'employé ne voit pas le
-- changement et n'est pas prévenu tant que le gérant n'a pas republié. À la
-- republication, seules les personnes dont le planning a changé sont prévenues.
-- Une modification faite par le gérant lui-même est appliquée tout de suite.

create table public.published_shifts (
  id uuid primary key,
  person_id uuid not null references public.people (id) on delete cascade,
  day date not null,
  slot smallint not null,
  kind public.shift_kind not null,
  start_time time,
  end_time time,
  site_id smallint references public.sites (id),
  pub_site smallint not null references public.sites (id)
);
create index published_shifts_person_day on public.published_shifts (person_id, day);
create index published_shifts_site_day on public.published_shifts (pub_site, day);
alter table public.published_shifts enable row level security;
grant select on public.published_shifts to authenticated;
create policy published_read on public.published_shifts for select to authenticated
  using (private.is_gerant() or person_id = private.my_person_id());

alter table public.notification_events add column pending boolean not null default false;

-- La semaine de ce point de vente a-t-elle déjà été publiée (même si des changements attendent) ?
create function private.was_published(p_site smallint, p_monday date) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.weeks w
                 where w.site_id = p_site and w.monday = p_monday
                   and (w.published_at is not null or w.status = 'publiee'))
$$;

-- Copie publiée existante : remplie à partir des semaines déjà publiées.
insert into public.published_shifts (id, person_id, day, slot, kind, start_time, end_time, site_id, pub_site)
select s.id, s.person_id, s.day, s.slot, s.kind, s.start_time, s.end_time, s.site_id,
       coalesce(s.site_id, p.home_site)
from public.shifts s join public.people p on p.id = s.person_id
where coalesce(s.site_id, p.home_site) is not null
  and private.was_published(coalesce(s.site_id, p.home_site), private.week_of(s.day));

create or replace function private.log_shift_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  r public.shifts;
  sites smallint[] := '{}';
  site smallint;
  pub boolean := false;
  -- Le gérant (ou un traitement du serveur) : changement appliqué tout de suite.
  live boolean := private.is_gerant() or private.my_person_id() is null;
begin
  r := coalesce(new, old);
  insert into public.audit_log (actor_id, actor_role, entity, action, person_id, site_id, day, before, after)
  values (private.my_person_id(), private.my_role(), 'shift', lower(tg_op), r.person_id,
          coalesce(r.site_id, private.home_site(r.person_id)), r.day,
          case when tg_op <> 'INSERT' then to_jsonb(old) end,
          case when tg_op <> 'DELETE' then to_jsonb(new) end);

  if tg_op <> 'INSERT' then
    site := coalesce(old.site_id, private.home_site(old.person_id));
    sites := sites || site;
    pub := pub or private.was_published(site, private.week_of(old.day));
    if live then
      delete from public.published_shifts where id = old.id;
    end if;
  end if;
  if tg_op <> 'DELETE' then
    site := coalesce(new.site_id, private.home_site(new.person_id));
    sites := sites || site;
    pub := pub or private.was_published(site, private.week_of(new.day));
    if live and site is not null and private.was_published(site, private.week_of(new.day)) then
      insert into public.published_shifts (id, person_id, day, slot, kind, start_time, end_time, site_id, pub_site)
      values (new.id, new.person_id, new.day, new.slot, new.kind, new.start_time, new.end_time, new.site_id, site)
      on conflict (id) do update set person_id = excluded.person_id, day = excluded.day, slot = excluded.slot,
        kind = excluded.kind, start_time = excluded.start_time, end_time = excluded.end_time,
        site_id = excluded.site_id, pub_site = excluded.pub_site;
    end if;
  end if;

  -- Seuls les changements sur une semaine déjà publiée sont notifiés.
  if pub then
    insert into public.notification_events (kind, person_id, site_ids, monday, actor_id, pending)
    values ('modification', r.person_id, array(select distinct unnest(sites)), private.week_of(r.day),
            private.my_person_id(), not live);
    if not live then
      -- La semaine passe « à valider » pour le gérant.
      update public.weeks w
         set status = 'soumise', submitted_by = private.my_person_id(), submitted_at = now()
       where w.site_id = any (sites) and w.monday = private.week_of(r.day) and w.status = 'publiee';
    end if;
  end if;
  return null;
end $$;

create or replace function public.publish_week(p_site smallint, p_monday date)
returns public.weeks
language plpgsql security definer set search_path = '' as $$
declare
  w public.weeks;
  changed uuid[];
begin
  if not private.is_gerant() then
    raise exception 'Seul le gérant peut publier une semaine' using errcode = '42501';
  end if;
  if extract(isodow from p_monday) <> 1 then
    raise exception 'La date doit être un lundi' using errcode = 'P0001';
  end if;

  -- Personnes dont le planning publié change (toutes à la première publication).
  with live as (
    select s.person_id, s.day, s.kind, s.start_time, s.end_time, s.site_id
    from public.shifts s join public.people p on p.id = s.person_id
    where p.active and s.day between p_monday and p_monday + 6 and coalesce(s.site_id, p.home_site) = p_site
  ), snap as (
    select s.person_id, s.day, s.kind, s.start_time, s.end_time, s.site_id
    from public.published_shifts s
    where s.pub_site = p_site and s.day between p_monday and p_monday + 6
  ), diff as (
    (select * from live except select * from snap)
    union all
    (select * from snap except select * from live)
  )
  select coalesce(array_agg(distinct d.person_id), '{}') into changed from diff d;

  insert into public.weeks (site_id, monday, status, published_by, published_at)
  values (p_site, p_monday, 'publiee', private.my_person_id(), now())
  on conflict (site_id, monday) do update
    set status = 'publiee', published_by = excluded.published_by, published_at = excluded.published_at,
        submitted_by = null, submitted_at = null
  returning * into w;

  -- Nouvelle copie publiée pour ce point de vente et cette semaine.
  delete from public.published_shifts where pub_site = p_site and day between p_monday and p_monday + 6;
  insert into public.published_shifts (id, person_id, day, slot, kind, start_time, end_time, site_id, pub_site)
  select s.id, s.person_id, s.day, s.slot, s.kind, s.start_time, s.end_time, s.site_id, p_site
  from public.shifts s join public.people p on p.id = s.person_id
  where s.day between p_monday and p_monday + 6 and coalesce(s.site_id, p.home_site) = p_site
  on conflict (id) do update set person_id = excluded.person_id, day = excluded.day, slot = excluded.slot,
    kind = excluded.kind, start_time = excluded.start_time, end_time = excluded.end_time,
    site_id = excluded.site_id, pub_site = excluded.pub_site;

  -- Les avis de modification en attente de validation sont remplacés par l'avis de publication.
  update public.notification_events set processed_at = now()
   where processed_at is null and kind = 'modification' and pending
     and monday = p_monday and p_site = any (site_ids);

  insert into public.audit_log (actor_id, actor_role, entity, action, site_id, day)
  values (private.my_person_id(), private.my_role(), 'week', 'publish', p_site, p_monday);
  insert into public.notification_events (kind, person_id, site_ids, monday, actor_id)
  select 'publication', c.person_id, array[p_site], p_monday, private.my_person_id()
  from unnest(changed) as c(person_id) join public.people p on p.id = c.person_id and p.active;
  return w;
end $$;

create or replace function public.unpublish_week(p_site smallint, p_monday date)
returns public.weeks
language plpgsql security definer set search_path = '' as $$
declare
  w public.weeks;
begin
  if not private.is_gerant() then
    raise exception 'Seul le gérant peut annuler une publication' using errcode = '42501';
  end if;
  update public.weeks
     set status = 'brouillon', published_by = null, published_at = null,
         submitted_by = null, submitted_at = null
   where site_id = p_site and monday = p_monday and (published_at is not null or status = 'publiee')
  returning * into w;
  if w is null then
    raise exception 'Cette semaine n''est pas publiée' using errcode = 'P0001';
  end if;
  delete from public.published_shifts where pub_site = p_site and day between p_monday and p_monday + 6;
  delete from public.outbox o
   using public.notification_events e
   where o.event_id = e.id and o.sent_at is null
     and e.kind = 'publication' and e.monday = p_monday and p_site = any (e.site_ids);
  update public.notification_events set processed_at = now()
   where processed_at is null and kind in ('publication', 'modification') and monday = p_monday and p_site = any (site_ids);
  insert into public.audit_log (actor_id, actor_role, entity, action, site_id, day)
  values (private.my_person_id(), private.my_role(), 'week', 'unpublish', p_site, p_monday);
  return w;
end $$;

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
    -- L'employé n'est prévenu d'une modification que si elle vient du gérant ;
    -- sinon il le sera à la republication.
    select e.id, e.person_id, false from ev e where e.kind = 'modification' and not e.pending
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
  join public.people p on p.id = t.recipient_id and p.active and p.auth_user_id is not null
  where t.recipient_id is distinct from e.actor_id
  group by t.recipient_id, t.event_id
  on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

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
             select w.site_id, w.monday, w.status, w.submitted_at, w.published_at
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

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.published_shifts;
  end if;
end $$;
