-- Le gérant peut aussi programmer des activités dans l'agenda de l'assistant (Régis, 16/12).
-- L'assistant est prévenu ; il peut cocher ces activités « faites » mais pas les modifier ni les supprimer.
alter table public.agenda_items add column created_by uuid references public.people (id) on delete set null;
update public.agenda_items set created_by = person_id where created_by is null;

alter table public.notification_events drop constraint notification_events_kind_check;
alter table public.notification_events add constraint notification_events_kind_check
  check (kind in ('publication', 'modification', 'soumission', 'conge', 'agenda'));

create function private.is_assistant_person(p uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.people where id = p and role = 'assistant' and active)
$$;

drop policy agenda_insert on public.agenda_items;
drop policy agenda_update on public.agenda_items;
drop policy agenda_delete on public.agenda_items;
create policy agenda_insert on public.agenda_items for insert to authenticated
  with check (day >= (now() at time zone 'Europe/Paris')::date and (
    (person_id = private.my_person_id() and private.is_assistant())
    or (private.is_gerant() and private.is_assistant_person(person_id))));
create policy agenda_update on public.agenda_items for update to authenticated
  using ((person_id = private.my_person_id() and private.is_assistant() and day >= (now() at time zone 'Europe/Paris')::date - 1)
         or (private.is_gerant() and day >= (now() at time zone 'Europe/Paris')::date))
  with check ((person_id = private.my_person_id() and day >= (now() at time zone 'Europe/Paris')::date - 1)
              or (private.is_gerant() and private.is_assistant_person(person_id) and day >= (now() at time zone 'Europe/Paris')::date));
create policy agenda_delete on public.agenda_items for delete to authenticated
  using (day >= (now() at time zone 'Europe/Paris')::date and (
    (person_id = private.my_person_id() and private.is_assistant() and created_by = person_id)
    or private.is_gerant()));

-- Auteur posé par le serveur ; une activité du gérant ne se modifie pas par l'assistant (sauf « faite »).
create function private.agenda_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := coalesce(private.my_person_id(), new.created_by, new.person_id);
    return new;
  end if;
  new.created_by := old.created_by;
  if not private.is_gerant() and old.created_by is distinct from old.person_id
     and (new.day, new.start_time, new.end_time, new.title, new.person_id)
         is distinct from (old.day, old.start_time, old.end_time, old.title, old.person_id) then
    raise exception 'Activité programmée par le gérant : vous pouvez seulement la cocher comme faite' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger agenda_guard before insert or update on public.agenda_items
  for each row execute function private.agenda_guard();

-- Avis à l'assistant quand le gérant ajoute, change ou retire une activité.
create function private.agenda_notify() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  r public.agenda_items := case when tg_op = 'DELETE' then old else new end;
  what text;
  ev bigint;
begin
  if not private.is_gerant() then return null; end if;
  if tg_op = 'UPDATE' and (new.day, new.start_time, new.end_time, new.title) is not distinct from (old.day, old.start_time, old.end_time, old.title) then
    return null;
  end if;
  what := case tg_op when 'INSERT' then 'a ajouté une activité à votre agenda'
                     when 'UPDATE' then 'a modifié une activité de votre agenda'
                     else 'a retiré une activité de votre agenda' end;
  insert into public.notification_events (kind, person_id, monday, actor_id, processed_at, title, message)
  values ('agenda', r.person_id, private.week_of(r.day), private.my_person_id(), now(), 'Agenda',
          'Le gérant ' || what || ' : ' || private.fr_day(r.day)
            || coalesce(', ' || to_char(r.start_time, 'HH24:MI') || coalesce('–' || to_char(r.end_time, 'HH24:MI'), ''), '')
            || ' : ' || r.title || '.')
  returning id into ev;
  insert into public.outbox (recipient_id, event_id, immediate)
  select p.id, ev, true from public.people p
  where p.id = r.person_id and p.active and p.auth_user_id is not null
  on conflict do nothing;
  return null;
end $$;
create trigger agenda_notify after insert or update or delete on public.agenda_items
  for each row execute function private.agenda_notify();

revoke all on all functions in schema private from public;
grant execute on all functions in schema private to authenticated;
