-- Qui travaille sur la semaine : dernière personne (gérant, responsable ou assistant)
-- qui a modifié un service, et à quelle heure. Affiché en petite note sur le planning
-- (Régis, 16/12/2026).
alter table public.weeks
  add column last_editor_id uuid references public.people (id) on delete set null,
  add column last_editor_name text,
  add column last_editor_role public.app_role,
  add column last_edit_at timestamptz;

create function private.note_week_editor() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  r public.shifts := coalesce(new, old);
  me uuid := private.my_person_id();
  site smallint;
  nm text;
  rl public.app_role;
begin
  if me is null then return null; end if;
  site := coalesce(r.site_id, private.home_site(r.person_id));
  if site is null then return null; end if;
  select p.full_name, p.role into nm, rl from public.people p where p.id = me;
  insert into public.weeks (site_id, monday, last_editor_id, last_editor_name, last_editor_role, last_edit_at)
  values (site, private.week_of(r.day), me, nm, rl, now())
  on conflict (site_id, monday) do update
    set last_editor_id = excluded.last_editor_id, last_editor_name = excluded.last_editor_name,
        last_editor_role = excluded.last_editor_role, last_edit_at = excluded.last_edit_at;
  return null;
end $$;

create trigger shifts_note_week_editor after insert or update or delete on public.shifts
  for each row execute function private.note_week_editor();
