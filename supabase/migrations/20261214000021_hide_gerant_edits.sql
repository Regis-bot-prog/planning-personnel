-- Tant que le gérant n'a pas validé ses modifications d'une semaine publiée, les
-- responsables et l'assistant voient la version publiée et ne peuvent pas la modifier
-- (Régis, 14/12/2026).
alter table public.weeks add column gerant_editing boolean not null default false;

-- Validation, refus ou annulation : la semaine n'est plus « en cours de modification ».
create function private.weeks_clear_editing() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status <> 'soumise' then new.gerant_editing := false; end if;
  return new;
end $$;
-- Semaines que le gérant est déjà en train de modifier au moment de la mise en ligne.
update public.weeks w set gerant_editing = true
 from public.people p
 where p.id = w.submitted_by and p.role = 'gerant' and w.status = 'soumise' and w.published_at is not null;

create trigger weeks_clear_editing before update on public.weeks
  for each row execute function private.weeks_clear_editing();

-- Les responsables et l'assistant lisent la version publiée de leurs personnes.
create policy published_read_mgr on public.published_shifts for select to authenticated
  using (private.resp_sees_week(person_id, private.week_of(day)));

-- Pendant que le gérant modifie : pas de modification par les autres.
create function private.block_while_gerant_edits() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r public.shifts := coalesce(new, old);
begin
  if private.my_person_id() is not null and not private.is_gerant() and exists (
       select 1 from public.weeks w
        where w.gerant_editing and w.monday = private.week_of(r.day)
          and w.site_id = coalesce(r.site_id, private.home_site(r.person_id))) then
    raise exception 'Le gérant est en train de modifier cette semaine : attendez sa validation.' using errcode = '42501';
  end if;
  return coalesce(new, old);
end $$;
create trigger shifts_block_gerant_edits before insert or update or delete on public.shifts
  for each row execute function private.block_while_gerant_edits();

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
      -- Modifications du gérant en cours : cachées aux responsables et à l'assistant.
      if private.is_gerant() then
        update public.weeks w set gerant_editing = true
         where w.site_id = any (sites) and w.monday = private.week_of(r.day) and not w.gerant_editing
           and (w.published_at is not null or w.status <> 'brouillon');
      end if;
    end if;
  end if;
  return null;
end $$;
