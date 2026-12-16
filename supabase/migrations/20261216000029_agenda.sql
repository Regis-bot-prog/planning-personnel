-- Agenda de l'assistant de direction (Régis, 16/12) : il programme ses activités
-- (jour, heure facultative, texte). Lui seul les écrit, le gérant les lit.
-- Une activité se crée, se modifie ou se supprime tant que son jour n'est pas passé.
create table public.agenda_items (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references public.people (id) on delete cascade,
  day date not null,
  start_time time,
  end_time time,
  title text not null check (length(btrim(title)) between 1 and 500),
  done boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_time is null or (start_time is not null and end_time > start_time))
);
create index agenda_items_person_day on public.agenda_items (person_id, day);
alter table public.agenda_items enable row level security;
grant select, insert, update, delete on public.agenda_items to authenticated;

create policy agenda_read on public.agenda_items for select to authenticated
  using (private.is_gerant() or person_id = private.my_person_id());
create policy agenda_insert on public.agenda_items for insert to authenticated
  with check (person_id = private.my_person_id() and private.is_assistant()
              and day >= (now() at time zone 'Europe/Paris')::date);
-- Modifier : jusqu'au jour même ; « fait » peut encore se cocher la veille (comme le journal).
create policy agenda_update on public.agenda_items for update to authenticated
  using (person_id = private.my_person_id() and private.is_assistant()
         and day >= (now() at time zone 'Europe/Paris')::date - 1)
  with check (person_id = private.my_person_id()
              and day >= (now() at time zone 'Europe/Paris')::date - 1);
create policy agenda_delete on public.agenda_items for delete to authenticated
  using (person_id = private.my_person_id() and private.is_assistant()
         and day >= (now() at time zone 'Europe/Paris')::date);

create trigger agenda_touch before update on public.agenda_items for each row execute function private.journal_touch();
