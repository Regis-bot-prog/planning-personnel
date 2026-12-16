-- Le gérant est prévenu quand l'assistant ajoute, modifie ou retire une activité de son agenda,
-- et quand il coche « faite » une activité que le gérant lui a programmée (Régis, 16/12).
create or replace function private.agenda_notify() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  r public.agenda_items := case when tg_op = 'DELETE' then old else new end;
  me uuid := private.my_person_id();
  content_changed boolean := tg_op <> 'UPDATE'
    or (new.day, new.start_time, new.end_time, new.title) is distinct from (old.day, old.start_time, old.end_time, old.title);
  what text;
  who text;
  recipients uuid[];
  ev bigint;
  detail text := private.fr_day(r.day)
    || coalesce(', ' || to_char(r.start_time, 'HH24:MI') || coalesce('–' || to_char(r.end_time, 'HH24:MI'), ''), '')
    || ' : ' || r.title || '.';
begin
  if me is null then return null; end if;
  if private.is_gerant() then
    if not content_changed then return null; end if;
    what := 'Le gérant ' || case tg_op when 'INSERT' then 'a ajouté une activité à votre agenda'
                                       when 'UPDATE' then 'a modifié une activité de votre agenda'
                                       else 'a retiré une activité de votre agenda' end;
    recipients := array[r.person_id];
  elsif me = r.person_id then
    select full_name into who from public.people where id = me;
    if content_changed then
      what := who || ' ' || case tg_op when 'INSERT' then 'a programmé une activité'
                                       when 'UPDATE' then 'a modifié une activité'
                                       else 'a retiré une activité' end;
    elsif new.done and not old.done and old.created_by is distinct from old.person_id then
      what := who || ' a fait l''activité que vous lui aviez programmée';
    else
      return null;
    end if;
    select coalesce(array_agg(id), '{}') into recipients from public.people where role = 'gerant' and active;
  else
    return null;
  end if;
  insert into public.notification_events (kind, person_id, monday, actor_id, processed_at, title, message)
  values ('agenda', r.person_id, private.week_of(r.day), me, now(), 'Agenda', what || ' : ' || detail)
  returning id into ev;
  insert into public.outbox (recipient_id, event_id, immediate)
  select p.id, ev, true from public.people p
  where p.id = any (recipients) and p.id <> me and p.active and p.auth_user_id is not null
  on conflict do nothing;
  return null;
end $$;
