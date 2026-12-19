-- Base hebdomadaire datée : un changement de base s'applique à partir d'une semaine
-- choisie, sans toucher aux semaines d'avant (Régis, 19/12/2026).
-- people.weekly_base reste la base actuelle ; base_history garde les bases d'avant :
-- la ligne (personne, until_monday, base) vaut pour les semaines qui commencent avant
-- until_monday (et après la ligne précédente).
create table public.base_history (
  person_id uuid not null references public.people (id) on delete cascade,
  until_monday date not null check (extract(isodow from until_monday) = 1),
  weekly_base numeric(4,1) not null check (weekly_base between 0 and 60),
  created_at timestamptz not null default now(),
  primary key (person_id, until_monday)
);
alter table public.base_history enable row level security;
grant select on public.base_history to authenticated;
-- Lisible par ceux qui voient la personne (même règle que la fiche).
create policy base_history_read on public.base_history for select to authenticated
  using (exists (select 1 from public.people p where p.id = person_id));

-- À chaque changement de base : l'ancienne base est gardée pour les semaines d'avant.
-- Par défaut le changement vaut à partir de la semaine en cours ; change_weekly_base
-- permet de choisir la semaine.
create function private.keep_old_base() returns trigger
language plpgsql security definer set search_path = '' as $$
declare d date := coalesce(nullif(current_setting('app.base_from', true), '')::date, private.week_of(current_date));
begin
  if new.weekly_base is distinct from old.weekly_base then
    d := private.week_of(d);
    if exists (select 1 from public.base_history h where h.person_id = new.id and h.until_monday > d) then
      raise exception 'Un changement de base plus récent existe déjà pour cette personne : choisissez une semaine après celui-ci.' using errcode = 'P0001';
    end if;
    insert into public.base_history (person_id, until_monday, weekly_base)
    values (new.id, d, old.weekly_base)
    on conflict (person_id, until_monday) do nothing;
  end if;
  return new;
end $$;
create trigger people_keep_old_base after update of weekly_base on public.people
  for each row execute function private.keep_old_base();

-- Changer la base à partir d'une semaine donnée (droits habituels sur la fiche).
create function public.change_weekly_base(p_person uuid, p_base numeric, p_from date)
returns void
language plpgsql set search_path = '' as $$
begin
  perform set_config('app.base_from', private.week_of(p_from)::text, true);
  update public.people set weekly_base = p_base where id = p_person;
  if not found then raise exception 'Action non autorisée' using errcode = '42501'; end if;
end $$;
revoke all on function public.change_weekly_base(uuid, numeric, date) from public, anon;
grant execute on function public.change_weekly_base(uuid, numeric, date) to authenticated;
