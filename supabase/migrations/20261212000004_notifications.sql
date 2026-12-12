-- Notifications : abonnements push, boîte d'envoi par destinataire, journal des SMS.

-- Enregistre l'abonnement push de l'appareil pour la personne connectée
-- (un téléphone partagé passe au dernier compte connecté).
create function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text)
returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := private.my_person_id();
begin
  if me is null then raise exception 'Connexion requise' using errcode = '42501'; end if;
  if p_endpoint !~ '^https://' or length(p_endpoint) > 1000 then
    raise exception 'Abonnement invalide' using errcode = 'P0001';
  end if;
  insert into public.push_subscriptions (person_id, endpoint, p256dh, auth)
  values (me, p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update set person_id = excluded.person_id, p256dh = excluded.p256dh,
    auth = excluded.auth, created_at = now();
end $$;
revoke all on function public.save_push_subscription(text, text, text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text) to authenticated;

-- Boîte d'envoi : un avis par destinataire et par événement.
create table public.outbox (
  id bigint generated always as identity primary key,
  recipient_id uuid not null references public.people (id) on delete cascade,
  event_id bigint not null references public.notification_events (id) on delete cascade,
  immediate boolean not null,          -- publication / soumission : envoi sans attendre
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  unique (recipient_id, event_id)
);
create index outbox_pending_idx on public.outbox (recipient_id) where sent_at is null;
alter table public.outbox enable row level security;   -- aucun accès hors serveur d'envoi

create table public.sms_log (
  id bigint generated always as identity primary key,
  sent_at timestamptz not null default now(),
  person_id uuid references public.people (id) on delete set null
);
alter table public.sms_log enable row level security;

-- Répartit les nouveaux événements entre leurs destinataires :
--  publication  -> l'employé concerné
--  modification -> l'employé, les responsables des points touchés et de son rattachement, les gérants
--  soumission   -> les gérants
-- L'auteur d'un changement n'est pas prévenu de son propre changement.
create function public.dispatch_notification_events()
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
       and (r.home_site = any (e.site_ids) or r.home_site = private.home_site(e.person_id))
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

-- Destinataires prêts : un avis immédiat en attente, ou plus aucun changement
-- depuis p_delay (les changements rapprochés partent ensemble dans un seul message).
create function public.ready_recipients(p_delay interval)
returns table (recipient_id uuid)
language sql stable security definer set search_path = '' as $$
  select o.recipient_id
  from public.outbox o
  where o.sent_at is null
  group by o.recipient_id
  having bool_or(o.immediate) or max(o.created_at) <= now() - p_delay
$$;

revoke all on function public.dispatch_notification_events() from public, anon, authenticated;
revoke all on function public.ready_recipients(interval) from public, anon, authenticated;
grant execute on function public.dispatch_notification_events() to service_role;
grant execute on function public.ready_recipients(interval) to service_role;
grant select, update on public.outbox to service_role;
grant select, insert on public.sms_log to service_role;
grant select, delete on public.push_subscriptions to service_role;
grant select on public.notification_events, public.people, public.sites to service_role;
