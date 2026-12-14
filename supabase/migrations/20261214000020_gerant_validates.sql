-- Le gérant garde la main sur tous les envois (choix de Régis, 14/12/2026) :
-- sur une semaine déjà publiée, ses propres modifications ne sont plus appliquées
-- tout de suite. Elles attendent « Valider les modifications » (publish_week), qui
-- prévient seulement les personnes dont le planning a changé. Les modifications en
-- attente ne préviennent plus que le gérant (plus les responsables ni l'assistant).

create or replace function private.log_shift_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  r public.shifts;
  sites smallint[] := '{}';
  site smallint;
  pub boolean := false;
  -- Seul un traitement du serveur s'applique tout de suite. Les changements du gérant
  -- attendent eux aussi qu'il clique sur « Valider les modifications » (choix de Régis, 14/12).
  live boolean := private.my_person_id() is null;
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
     where e.kind = 'modification' and not e.pending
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
