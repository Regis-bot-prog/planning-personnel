-- Absence et maladie : traitées partout comme un congé (journée entière, sans horaire).
create function private.is_all_day(k public.shift_kind) returns boolean
language sql immutable set search_path = '' as $$
  select k::text in ('conge', 'absence', 'maladie')
$$;
grant execute on function private.is_all_day(public.shift_kind) to authenticated;

alter table public.shifts drop constraint shifts_check;
alter table public.shifts add constraint shifts_check check (
  (private.is_all_day(kind) and start_time is null and end_time is null and site_id is null)
  or (not private.is_all_day(kind) and start_time is not null and end_time is not null
      and site_id is not null and start_time <> end_time)
);

create or replace function private.resp_may_edit(p_person uuid, p_kind public.shift_kind, p_site smallint) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.resp_can_write() and (
    p_site = any (private.my_sites())
    or (private.is_all_day(p_kind) and private.attached_any(p_person, private.my_sites()))
  )
$$;

create or replace function private.resp_may_place(p_person uuid, p_day date, p_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.attached_any(p_person, private.my_sites())
    or not exists (
      select 1 from public.shifts s
      where s.person_id = p_person and s.day = p_day and s.id <> p_id
        and (private.is_all_day(s.kind) or private.attached(p_person, s.site_id))
    )
$$;

create or replace function private.check_shift_day() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  o record;
  s1 int; e1 int; s2 int; e2 int;
begin
  for o in select * from public.shifts
           where person_id = new.person_id and day = new.day and id <> new.id
  loop
    if private.is_all_day(new.kind) or private.is_all_day(o.kind) then
      raise exception 'Un congé, une absence ou une maladie occupe toute la journée' using errcode = 'P0001';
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

create or replace function public.save_day(p_person uuid, p_day date, p_shifts jsonb)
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
            case when item->>'kind' in ('conge', 'absence', 'maladie') then null else (item->>'start')::time end,
            case when item->>'kind' in ('conge', 'absence', 'maladie') then null else (item->>'end')::time end,
            case when item->>'kind' in ('conge', 'absence', 'maladie') then null else (item->>'site')::smallint end);
  end loop;

  return query select * from public.shifts where person_id = p_person and day = p_day order by start_time nulls first;
end $$;
