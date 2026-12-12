-- Planning du personnel : schéma, contrôles et règles d'accès.
-- Toutes les règles de droits sont appliquées ici, par la base (Row Level Security),
-- pour qu'un client qui contourne l'interface n'obtienne rien de plus.
-- Rôles : employe, responsable (rattaché à un point de vente), gerant.

-- ---------------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------------
create type public.app_role as enum ('employe', 'responsable', 'gerant');
create type public.manager_level as enum ('lecture', 'modification');
create type public.week_status as enum ('brouillon', 'soumise', 'publiee');
create type public.shift_kind as enum ('midi', 'soir', 'continu', 'conge');

create schema if not exists private;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table public.sites (
  id smallint primary key,
  name text not null unique check (length(trim(name)) between 1 and 60)
);

create table public.people (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique,                 -- compte de connexion (auth.users.id), nul tant que non invité
  full_name text not null check (length(trim(full_name)) between 1 and 100),
  email text check (email is null or email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  phone text check (phone is null or phone ~ '^\+[0-9]{8,15}$'),
  sms_consent_at timestamptz,               -- consentement aux SMS de secours
  role public.app_role not null default 'employe',
  home_site smallint references public.sites (id),
  weekly_base numeric(4,1) not null default 35 check (weekly_base between 0 and 60),
  manager_level public.manager_level,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  check (role = 'gerant' or home_site is not null),
  check ((role = 'responsable') = (manager_level is not null))
);

create table public.weeks (
  site_id smallint not null references public.sites (id),
  monday date not null check (extract(isodow from monday) = 1),
  status public.week_status not null default 'brouillon',
  submitted_by uuid references public.people (id),
  submitted_at timestamptz,
  published_by uuid references public.people (id),
  published_at timestamptz,
  primary key (site_id, monday)
);

create table public.shifts (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references public.people (id) on delete cascade,
  day date not null,
  slot smallint not null check (slot in (1, 2)),   -- 2 services maximum par jour
  kind public.shift_kind not null,
  start_time time,
  end_time time,
  site_id smallint references public.sites (id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.people (id),
  unique (person_id, day, slot),
  check (
    (kind = 'conge' and start_time is null and end_time is null and site_id is null)
    or (kind <> 'conge' and start_time is not null and end_time is not null
        and site_id is not null and start_time <> end_time)
  )
);
create index shifts_day_idx on public.shifts (day);
create index shifts_site_day_idx on public.shifts (site_id, day);

-- Historique : qui a changé quoi et quand (lisible par le gérant uniquement).
create table public.audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor_id uuid,
  actor_role public.app_role,
  entity text not null,          -- 'shift', 'week', 'person'
  action text not null,          -- 'insert', 'update', 'delete', 'submit', 'publish', 'remove'
  person_id uuid,
  site_id smallint,
  day date,
  before jsonb,
  after jsonb
);
create index audit_log_at_idx on public.audit_log (at desc);

-- File d'événements à notifier ; un envoi planifié les regroupe par destinataire.
create table public.notification_events (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  kind text not null check (kind in ('publication', 'modification', 'soumission')),
  person_id uuid references public.people (id) on delete cascade,  -- employé concerné
  site_ids smallint[] not null default '{}',                       -- points de vente touchés
  monday date not null,
  actor_id uuid,
  processed_at timestamptz
);
create index notification_events_pending_idx on public.notification_events (created_at) where processed_at is null;

-- Abonnements aux notifications sur le téléphone (Web Push).
create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references public.people (id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Fonctions d'aide (schéma privé, non exposé par l'API)
-- Elles lisent les tables sans RLS (security definer) pour éviter la récursion.
-- ---------------------------------------------------------------------------
create function private.week_of(d date) returns date
language sql immutable as $$ select date_trunc('week', d)::date $$;

create function private.my_person_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select p.id from public.people p
  where p.auth_user_id = auth.uid() and p.active
$$;

create function private.my_role() returns public.app_role
language sql stable security definer set search_path = '' as $$
  select p.role from public.people p
  where p.auth_user_id = auth.uid() and p.active
$$;

create function private.is_gerant() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select p.role = 'gerant' from public.people p
                   where p.auth_user_id = auth.uid() and p.active), false)
$$;

-- Point de vente du responsable connecté (nul si pas responsable actif).
create function private.resp_site() returns smallint
language sql stable security definer set search_path = '' as $$
  select p.home_site from public.people p
  where p.auth_user_id = auth.uid() and p.active and p.role = 'responsable'
$$;

create function private.resp_can_write() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select p.manager_level = 'modification' from public.people p
                   where p.auth_user_id = auth.uid() and p.active and p.role = 'responsable'), false)
$$;

create function private.home_site(p_person uuid) returns smallint
language sql stable security definer set search_path = '' as $$
  select p.home_site from public.people p where p.id = p_person
$$;

create function private.is_published(p_site smallint, p_monday date) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.weeks w
                 where w.site_id = p_site and w.monday = p_monday and w.status = 'publiee')
$$;

-- Le responsable connecté voit-il la semaine complète de cet employé ?
-- Oui si l'employé est rattaché à son point de vente, ou s'il y fait au moins
-- un service cette semaine-là.
create function private.resp_sees_week(p_person uuid, p_monday date) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.resp_site() is not null and (
    private.home_site(p_person) = private.resp_site()
    or exists (select 1 from public.shifts s
               where s.person_id = p_person
                 and s.day between p_monday and p_monday + 6
                 and s.site_id = private.resp_site())
  )
$$;

-- Le responsable connecté voit-il cette personne (nom, base) ?
create function private.resp_sees_person(p_person uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.resp_site() is not null and (
    p_person = private.my_person_id()
    or private.home_site(p_person) = private.resp_site()
    or exists (select 1 from public.shifts s
               where s.person_id = p_person and s.site_id = private.resp_site())
  )
$$;

-- Le responsable connecté peut-il modifier ou supprimer ce service ?
-- Seulement un service situé dans son point de vente, ou un congé d'un de ses employés.
create function private.resp_may_edit(p_person uuid, p_kind public.shift_kind, p_site smallint) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.resp_can_write() and (
    p_site = private.resp_site()
    or (p_kind = 'conge' and private.home_site(p_person) = private.resp_site())
  )
$$;

-- Le responsable connecté peut-il placer cet employé ce jour-là ?
-- Pour un employé d'un autre point de vente : pas un jour où il a un service
-- dans son point de vente de rattachement, ni un jour de congé.
create function private.resp_may_place(p_person uuid, p_day date, p_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.home_site(p_person) = private.resp_site()
    or not exists (
      select 1 from public.shifts s
      where s.person_id = p_person and s.day = p_day and s.id <> p_id
        and (s.kind = 'conge' or s.site_id = private.home_site(p_person))
    )
$$;

revoke all on all functions in schema private from public;
grant usage on schema private to authenticated;
grant execute on all functions in schema private to authenticated;

-- ---------------------------------------------------------------------------
-- Contrôles d'une journée : congé seul, pas de chevauchement.
-- ---------------------------------------------------------------------------
create function private.check_shift_day() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  o record;
  s1 int; e1 int; s2 int; e2 int;
begin
  for o in select * from public.shifts
           where person_id = new.person_id and day = new.day and id <> new.id
  loop
    if new.kind = 'conge' or o.kind = 'conge' then
      raise exception 'Un congé occupe toute la journée' using errcode = 'P0001';
    end if;
    s1 := extract(epoch from new.start_time)::int / 60;
    e1 := extract(epoch from new.end_time)::int / 60;
    if e1 <= s1 then e1 := e1 + 1440; end if;           -- passe minuit : fin le lendemain
    s2 := extract(epoch from o.start_time)::int / 60;
    e2 := extract(epoch from o.end_time)::int / 60;
    if e2 <= s2 then e2 := e2 + 1440; end if;
    if s1 < e2 and s2 < e1 then
      raise exception 'Les deux services de la journée se chevauchent' using errcode = 'P0001';
    end if;
  end loop;
  new.updated_at := now();
  new.updated_by := private.my_person_id();
  return new;
end $$;

create trigger shifts_check_day
before insert or update on public.shifts
for each row execute function private.check_shift_day();

-- ---------------------------------------------------------------------------
-- Historique et notifications à chaque modification d'un service
-- ---------------------------------------------------------------------------
create function private.log_shift_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  r public.shifts;
  sites smallint[] := '{}';
  pub boolean := false;
begin
  r := coalesce(new, old);
  insert into public.audit_log (actor_id, actor_role, entity, action, person_id, site_id, day, before, after)
  values (private.my_person_id(), private.my_role(), 'shift', lower(tg_op), r.person_id,
          coalesce(r.site_id, private.home_site(r.person_id)), r.day,
          case when tg_op <> 'INSERT' then to_jsonb(old) end,
          case when tg_op <> 'DELETE' then to_jsonb(new) end);

  if tg_op <> 'INSERT' then
    sites := sites || coalesce(old.site_id, private.home_site(old.person_id));
    pub := pub or private.is_published(coalesce(old.site_id, private.home_site(old.person_id)), private.week_of(old.day));
  end if;
  if tg_op <> 'DELETE' then
    sites := sites || coalesce(new.site_id, private.home_site(new.person_id));
    pub := pub or private.is_published(coalesce(new.site_id, private.home_site(new.person_id)), private.week_of(new.day));
  end if;

  -- Seuls les changements sur une semaine déjà publiée sont notifiés.
  if pub then
    insert into public.notification_events (kind, person_id, site_ids, monday, actor_id)
    values ('modification', r.person_id, array(select distinct unnest(sites)), private.week_of(r.day),
            private.my_person_id());
  end if;
  return null;
end $$;

create trigger shifts_log
after insert or update or delete on public.shifts
for each row execute function private.log_shift_change();

create function private.log_person_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.audit_log (actor_id, actor_role, entity, action, person_id, before, after)
  values (private.my_person_id(), private.my_role(), 'person', lower(tg_op), coalesce(new.id, old.id),
          case when tg_op <> 'INSERT' then to_jsonb(old) - 'auth_user_id' end,
          case when tg_op <> 'DELETE' then to_jsonb(new) - 'auth_user_id' end);
  return null;
end $$;

create trigger people_log
after insert or update or delete on public.people
for each row execute function private.log_person_change();

-- Il reste toujours au moins un gérant actif.
create function private.keep_one_gerant() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.people where role = 'gerant' and active) then
    raise exception 'Il doit rester au moins un gérant actif' using errcode = 'P0001';
  end if;
  return null;
end $$;

create constraint trigger people_keep_gerant
after update or delete on public.people
deferrable initially immediate
for each row execute function private.keep_one_gerant();

-- ---------------------------------------------------------------------------
-- Règles d'accès (RLS)
-- ---------------------------------------------------------------------------
alter table public.sites enable row level security;
alter table public.people enable row level security;
alter table public.weeks enable row level security;
alter table public.shifts enable row level security;
alter table public.audit_log enable row level security;
alter table public.notification_events enable row level security;
alter table public.push_subscriptions enable row level security;

revoke all on all tables in schema public from anon, authenticated;

-- Points de vente : lus par tout utilisateur actif, renommés par le gérant.
grant select, update (name) on public.sites to authenticated;
create policy sites_read on public.sites for select to authenticated
  using (private.my_person_id() is not null);
create policy sites_rename on public.sites for update to authenticated
  using (private.is_gerant()) with check (private.is_gerant());

-- Personnes : les coordonnées (e-mail, téléphone) ne sont pas lisibles directement ;
-- le gérant les obtient par la fonction admin_people().
grant select (id, full_name, role, home_site, weekly_base, manager_level, active)
  on public.people to authenticated;
grant insert, update, delete on public.people to authenticated;
create policy people_read on public.people for select to authenticated
  using (private.is_gerant()
         or id = private.my_person_id()
         or private.resp_sees_person(id));
create policy people_write on public.people for all to authenticated
  using (private.is_gerant()) with check (private.is_gerant());

-- Semaines : statut lisible par tout utilisateur actif ; changé uniquement
-- par submit_week() et publish_week().
grant select on public.weeks to authenticated;
create policy weeks_read on public.weeks for select to authenticated
  using (private.my_person_id() is not null);

-- Services
grant select, insert, update, delete on public.shifts to authenticated;

create policy shifts_read on public.shifts for select to authenticated
  using (
    private.is_gerant()
    or (person_id = private.my_person_id()
        and private.is_published(coalesce(site_id, private.home_site(person_id)), private.week_of(day)))
    or private.resp_sees_week(person_id, private.week_of(day))
  );

create policy shifts_insert on public.shifts for insert to authenticated
  with check (
    private.is_gerant()
    or (private.resp_may_edit(person_id, kind, site_id)
        and private.resp_may_place(person_id, day, id))
  );

create policy shifts_update on public.shifts for update to authenticated
  using (private.is_gerant() or private.resp_may_edit(person_id, kind, site_id))
  with check (
    private.is_gerant()
    or (private.resp_may_edit(person_id, kind, site_id)
        and private.resp_may_place(person_id, day, id))
  );

create policy shifts_delete on public.shifts for delete to authenticated
  using (private.is_gerant() or private.resp_may_edit(person_id, kind, site_id));

-- Historique : gérant uniquement, en lecture.
grant select on public.audit_log to authenticated;
create policy audit_read on public.audit_log for select to authenticated
  using (private.is_gerant());

-- File de notifications : aucun accès direct (traitée par le serveur d'envoi).

-- Abonnements push : chacun gère les siens.
grant select, insert, delete on public.push_subscriptions to authenticated;
create policy push_own on public.push_subscriptions for all to authenticated
  using (person_id = private.my_person_id())
  with check (person_id = private.my_person_id());

-- ---------------------------------------------------------------------------
-- Actions (appelées par l'application)
-- ---------------------------------------------------------------------------

-- Enregistre les services d'une journée pour un employé.
-- Remplace les services que l'appelant a le droit de modifier ; les autres
-- (par exemple ceux d'un autre point de vente pour un responsable) restent.
-- p_shifts : [{"kind":"midi","start":"11:30","end":"15:00","site":1}, ...]
create function public.save_day(p_person uuid, p_day date, p_shifts jsonb)
returns setof public.shifts
language plpgsql security invoker set search_path = '' as $$
declare
  item jsonb;
  free_slot smallint;
begin
  if jsonb_typeof(coalesce(p_shifts, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_shifts, '[]'::jsonb)) > 2 then
    raise exception '2 services maximum par jour' using errcode = 'P0001';
  end if;

  delete from public.shifts where person_id = p_person and day = p_day;   -- filtré par les règles d'accès

  for item in select value from jsonb_array_elements(coalesce(p_shifts, '[]'::jsonb))
              order by value->>'start' nulls first
  loop
    select sl into free_slot from unnest(array[1, 2]::smallint[]) sl
    where not exists (select 1 from public.shifts s where s.person_id = p_person and s.day = p_day and s.slot = sl)
    order by sl limit 1;
    if free_slot is null then
      raise exception '2 services maximum par jour' using errcode = 'P0001';
    end if;
    insert into public.shifts (person_id, day, slot, kind, start_time, end_time, site_id)
    values (p_person, p_day, free_slot, (item->>'kind')::public.shift_kind,
            case when item->>'kind' = 'conge' then null else (item->>'start')::time end,
            case when item->>'kind' = 'conge' then null else (item->>'end')::time end,
            case when item->>'kind' = 'conge' then null else (item->>'site')::smallint end);
  end loop;

  return query select * from public.shifts where person_id = p_person and day = p_day order by start_time nulls first;
end $$;

-- Le responsable (en modification) ou le gérant soumet une semaine.
create function public.submit_week(p_site smallint, p_monday date)
returns public.weeks
language plpgsql security definer set search_path = '' as $$
declare
  w public.weeks;
begin
  if not (private.is_gerant() or (private.resp_can_write() and private.resp_site() = p_site)) then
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
  insert into public.notification_events (kind, site_ids, monday, actor_id)
  values ('soumission', array[p_site], p_monday, private.my_person_id());
  return w;
end $$;

-- Seul le gérant publie une semaine ; chaque employé concerné sera prévenu.
create function public.publish_week(p_site smallint, p_monday date)
returns public.weeks
language plpgsql security definer set search_path = '' as $$
declare
  w public.weeks;
begin
  if not private.is_gerant() then
    raise exception 'Seul le gérant peut publier une semaine' using errcode = '42501';
  end if;
  if extract(isodow from p_monday) <> 1 then
    raise exception 'La date doit être un lundi' using errcode = 'P0001';
  end if;
  insert into public.weeks (site_id, monday, status, published_by, published_at)
  values (p_site, p_monday, 'publiee', private.my_person_id(), now())
  on conflict (site_id, monday) do update
    set status = 'publiee', published_by = excluded.published_by, published_at = excluded.published_at
  returning * into w;
  insert into public.audit_log (actor_id, actor_role, entity, action, site_id, day)
  values (private.my_person_id(), private.my_role(), 'week', 'publish', p_site, p_monday);
  insert into public.notification_events (kind, person_id, site_ids, monday, actor_id)
  select distinct 'publication', s.person_id, array[p_site], p_monday, private.my_person_id()
  from public.shifts s join public.people p on p.id = s.person_id
  where p.active and s.day between p_monday and p_monday + 6
    and coalesce(s.site_id, p.home_site) = p_site;
  return w;
end $$;

-- Le gérant retire un employé : accès coupé tout de suite, services à venir supprimés,
-- historique conservé.
create function public.remove_person(p_person uuid)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_gerant() then
    raise exception 'Action non autorisée' using errcode = '42501';
  end if;
  update public.people set active = false where id = p_person;
  delete from public.shifts where person_id = p_person and day >= (now() at time zone 'Europe/Paris')::date;
  delete from public.push_subscriptions where person_id = p_person;
end $$;

-- Liste complète des personnes avec coordonnées, pour le gérant.
create function public.admin_people()
returns setof public.people
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_gerant() then
    raise exception 'Action non autorisée' using errcode = '42501';
  end if;
  return query select * from public.people order by full_name;
end $$;

revoke all on function public.save_day(uuid, date, jsonb) from public, anon;
revoke all on function public.submit_week(smallint, date) from public, anon;
revoke all on function public.publish_week(smallint, date) from public, anon;
revoke all on function public.remove_person(uuid) from public, anon;
revoke all on function public.admin_people() from public, anon;
grant execute on function public.save_day(uuid, date, jsonb) to authenticated;
grant execute on function public.submit_week(smallint, date) to authenticated;
grant execute on function public.publish_week(smallint, date) to authenticated;
grant execute on function public.remove_person(uuid) to authenticated;
grant execute on function public.admin_people() to authenticated;

-- Points de vente initiaux (noms provisoires, modifiables par le gérant).
insert into public.sites (id, name) values (1, 'Centre-ville'), (2, 'Gare'), (3, 'Université');
