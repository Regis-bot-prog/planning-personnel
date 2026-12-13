-- Avis (e-mail, notification, SMS) seulement aux personnes déjà invitées (compte lié).
-- Une fiche sans invitation ne reçoit rien, même si son e-mail est renseigné.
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
  join public.people p on p.id = t.recipient_id and p.active and p.auth_user_id is not null
  where t.recipient_id is distinct from e.actor_id
  group by t.recipient_id, t.event_id
  on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
