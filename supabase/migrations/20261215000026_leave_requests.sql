-- Demandes de congés (Régis, 15/12/2026).
-- L'employé demande des journées entières, au moins 15 jours à l'avance ; une demande
-- plus tardive reste possible (« hors délai ») mais demande un arrangement avec un
-- collègue. Le gérant, le responsable (en modification) et l'assistant de ses
-- employés acceptent ou refusent ; un refus par le responsable ou l'assistant doit
-- être motivé et le gérant est prévenu. À l'acceptation, « Congé » est posé sur les
-- jours demandés (une semaine publiée passe « à valider », comme toute modification).
-- Pas de compteur de jours (choix de Régis).

create table public.leave_requests (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references public.people (id) on delete cascade,
  start_day date not null,
  end_day date not null,
  comment text check (length(comment) <= 1000),
  late boolean not null default false,
  status text not null default 'en_attente' check (status in ('en_attente', 'acceptee', 'refusee', 'annulee')),
  decided_by uuid references public.people (id),
  decided_at timestamptz,
  decision_note text check (length(decision_note) <= 1000),
  created_at timestamptz not null default now(),
  check (end_day >= start_day and end_day - start_day <= 62)
);
create index leave_requests_person_idx on public.leave_requests (person_id, start_day);
alter table public.leave_requests enable row level security;   -- lecture par list_leaves()
grant select on public.leave_requests to authenticated;   -- pour le direct ; écritures par les fonctions
create policy leave_read on public.leave_requests for select to authenticated
  using (person_id = private.my_person_id() or private.is_gerant()
         or (cardinality(private.my_sites()) > 0 and private.attached_any(person_id, private.my_sites())));

-- Messages des congés : envoyés tout de suite, texte composé ici.
alter table public.notification_events drop constraint notification_events_kind_check;
alter table public.notification_events add constraint notification_events_kind_check
  check (kind in ('publication', 'modification', 'soumission', 'conge'));
alter table public.notification_events add column message text;
alter table public.notification_events add column title text;

-- Qui peut décider pour cette personne ?
create function private.can_decide_leave(p_person uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_person <> coalesce(private.my_person_id(), '00000000-0000-0000-0000-000000000000'::uuid) and (
    private.is_gerant()
    or (private.resp_can_write()
        and private.attached_any(p_person, private.my_sites())
        and exists (select 1 from public.people p where p.id = p_person and p.role = 'employe'))
  )
$$;

-- Envoi immédiat d'un message de congé à une liste de personnes (invitées, actives).
create function private.notify_leave(p_recipients uuid[], p_person uuid, p_monday date, p_title text, p_message text)
returns void
language plpgsql security definer set search_path = '' as $$
declare ev bigint;
begin
  insert into public.notification_events (kind, person_id, monday, actor_id, processed_at, title, message)
  values ('conge', p_person, p_monday, private.my_person_id(), now(), p_title, p_message)
  returning id into ev;
  insert into public.outbox (recipient_id, event_id, immediate)
  select distinct r, ev, true
  from unnest(p_recipients) r join public.people p on p.id = r and p.active and p.auth_user_id is not null
  where r is distinct from private.my_person_id()
  on conflict do nothing;
end $$;

-- Gérants, et responsables / assistants qui gèrent cette personne.
create function private.leave_deciders(p_person uuid) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(r.id), '{}') from public.people r
  where r.active and r.id <> p_person and (
    r.role = 'gerant'
    or (r.role = 'responsable' and r.manager_level = 'modification' and private.attached(p_person, r.home_site))
    or (r.role = 'assistant' and private.attached_any(p_person, r.managed_sites)))
$$;

create function private.fr_day(d date) returns text
language sql immutable set search_path = '' as $$
  select (array['lundi','mardi','mercredi','jeudi','vendredi','samedi','dimanche'])[extract(isodow from d)::int]
         || ' ' || extract(day from d)::int || ' '
         || (array['janvier','février','mars','avril','mai','juin','juillet','août','septembre','octobre','novembre','décembre'])[extract(month from d)::int]
$$;

create function private.fr_period(a date, b date) returns text
language sql immutable set search_path = '' as $$
  select case when a = b then 'le ' || private.fr_day(a) else 'du ' || private.fr_day(a) || ' au ' || private.fr_day(b) end
$$;

create function public.request_leave(p_start date, p_end date, p_comment text)
returns public.leave_requests
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.my_person_id();
  today date := (now() at time zone 'Europe/Paris')::date;
  r public.leave_requests;
  who text;
begin
  if me is null or private.is_gerant() then
    raise exception 'Action non autorisée' using errcode = '42501';
  end if;
  if p_start is null or p_end is null or p_end < p_start then
    raise exception 'Dates invalides' using errcode = 'P0001';
  end if;
  if p_start <= today then
    raise exception 'La demande doit porter sur des jours à venir' using errcode = 'P0001';
  end if;
  if p_end - p_start > 62 then
    raise exception 'Deux mois maximum par demande' using errcode = 'P0001';
  end if;
  if p_start < today + 15 and coalesce(btrim(p_comment), '') = '' then
    raise exception 'Demande hors délai : expliquez dans le commentaire l''arrangement prévu avec un collègue' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.leave_requests l where l.person_id = me and l.status in ('en_attente', 'acceptee')
             and l.start_day <= p_end and l.end_day >= p_start) then
    raise exception 'Une demande existe déjà sur ces dates' using errcode = 'P0001';
  end if;
  insert into public.leave_requests (person_id, start_day, end_day, comment, late)
  values (me, p_start, p_end, nullif(btrim(p_comment), ''), p_start < today + 15)
  returning * into r;
  select full_name into who from public.people where id = me;
  perform private.notify_leave(private.leave_deciders(me), me, private.week_of(p_start),
    'Demande de congé',
    who || ' demande un congé ' || private.fr_period(p_start, p_end) || '.'
      || case when r.late then ' Demande hors délai.' else '' end
      || coalesce(' Commentaire : ' || r.comment, ''));
  return r;
end $$;

create function public.cancel_leave(p_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.leave_requests set status = 'annulee'
   where id = p_id and person_id = private.my_person_id() and status = 'en_attente';
  if not found then
    raise exception 'Cette demande ne peut plus être annulée' using errcode = 'P0001';
  end if;
end $$;

create function public.decide_leave(p_id uuid, p_accept boolean, p_note text)
returns public.leave_requests
language plpgsql security definer set search_path = '' as $$
declare
  r public.leave_requests;
  d date;
  who text;
  me_name text;
  note text := nullif(btrim(p_note), '');
  gerants uuid[];
begin
  select * into r from public.leave_requests where id = p_id for update;
  if r is null or not private.can_decide_leave(r.person_id) then
    raise exception 'Action non autorisée' using errcode = '42501';
  end if;
  if r.status <> 'en_attente' then
    raise exception 'Cette demande a déjà été traitée' using errcode = 'P0001';
  end if;
  if not p_accept and not private.is_gerant() and note is null then
    raise exception 'Indiquez le motif du refus : il sera transmis au gérant' using errcode = 'P0001';
  end if;

  if p_accept then
    -- Congé posé sur chaque jour demandé, à la place des services prévus.
    for d in select generate_series(r.start_day, r.end_day, interval '1 day')::date loop
      delete from public.shifts where person_id = r.person_id and day = d;
      insert into public.shifts (person_id, day, slot, kind) values (r.person_id, d, 1, 'conge');
    end loop;
  end if;

  update public.leave_requests
     set status = case when p_accept then 'acceptee' else 'refusee' end,
         decided_by = private.my_person_id(), decided_at = now(), decision_note = note
   where id = p_id
  returning * into r;

  select full_name into who from public.people where id = r.person_id;
  select full_name into me_name from public.people where id = private.my_person_id();
  -- L'employé.
  perform private.notify_leave(array[r.person_id], r.person_id, private.week_of(r.start_day),
    case when p_accept then 'Congé accepté' else 'Congé refusé' end,
    'Votre demande de congé ' || private.fr_period(r.start_day, r.end_day)
      || case when p_accept then ' est acceptée.' else ' est refusée.' end
      || coalesce(' Message : ' || note, ''));
  -- Le gérant, quand la décision vient du responsable ou de l'assistant.
  if not private.is_gerant() then
    select coalesce(array_agg(id), '{}') into gerants from public.people where role = 'gerant' and active;
    perform private.notify_leave(gerants, r.person_id, private.week_of(r.start_day),
      case when p_accept then 'Congé accepté' else 'Congé refusé' end,
      coalesce(me_name, 'Un responsable') || case when p_accept then ' a accepté' else ' a refusé' end
        || ' le congé de ' || who || ' ' || private.fr_period(r.start_day, r.end_day) || '.'
        || coalesce(' Motif : ' || note, ''));
  end if;
  -- Les responsables et l'assistant concernés : remplacement à prévoir.
  if p_accept then
    perform private.notify_leave(array(select x from unnest(private.leave_deciders(r.person_id)) x
                                       join public.people p on p.id = x and p.role <> 'gerant'),
      r.person_id, private.week_of(r.start_day), 'Congé accepté',
      'Congé de ' || who || ' ' || private.fr_period(r.start_day, r.end_day) || ' accepté : pensez au remplacement.');
  end if;
  return r;
end $$;

-- Liste des demandes visibles : les siennes, et celles des personnes gérées.
create function public.list_leaves()
returns table (id uuid, person_id uuid, full_name text, start_day date, end_day date, comment text, late boolean,
               status text, decided_by_name text, decided_at timestamptz, decision_note text, created_at timestamptz,
               mine boolean, can_decide boolean, published boolean)
language sql stable security definer set search_path = '' as $$
  select l.id, l.person_id, p.full_name, l.start_day, l.end_day, l.comment, l.late, l.status,
         d.full_name, l.decided_at, l.decision_note, l.created_at,
         l.person_id = private.my_person_id(),
         l.status = 'en_attente' and private.can_decide_leave(l.person_id),
         exists (select 1 from public.weeks w
                 where w.monday between private.week_of(l.start_day) and private.week_of(l.end_day)
                   and (w.published_at is not null or w.status = 'publiee')
                   and private.attached(l.person_id, w.site_id))
  from public.leave_requests l
  join public.people p on p.id = l.person_id
  left join public.people d on d.id = l.decided_by
  where l.person_id = private.my_person_id()
     or private.is_gerant()
     or (cardinality(private.my_sites()) > 0 and private.attached_any(l.person_id, private.my_sites())
         and p.role = 'employe')
  order by (l.status = 'en_attente') desc, l.start_day desc
  limit 300
$$;

revoke all on function public.request_leave(date, date, text) from public, anon;
revoke all on function public.cancel_leave(uuid) from public, anon;
revoke all on function public.decide_leave(uuid, boolean, text) from public, anon;
revoke all on function public.list_leaves() from public, anon;
grant execute on function public.request_leave(date, date, text) to authenticated;
grant execute on function public.cancel_leave(uuid) to authenticated;
grant execute on function public.decide_leave(uuid, boolean, text) to authenticated;
grant execute on function public.list_leaves() to authenticated;
revoke all on function private.notify_leave(uuid[], uuid, date, text, text) from public, authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.leave_requests;
  end if;
end $$;
