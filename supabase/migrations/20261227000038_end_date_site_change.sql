-- Fin de contrat et changement de point de vente datés (Régis, 27/12/2026).
-- end_date : dernier jour travaillé ; la personne n'apparaît plus au planning des semaines
--   qui commencent après, et aucun service ne peut y être posé.
-- Changement de point de vente : home_site devient le nouveau point tout de suite ;
--   prev_home_site garde l'ancien pour les semaines qui commencent avant site_from.
alter table public.people
  add column end_date date,
  add column prev_home_site smallint references public.sites (id),
  add column site_from date check (site_from is null or extract(isodow from site_from) = 1);
grant select (end_date, prev_home_site, site_from) on public.people to authenticated;

-- L'ancien point de vente garde l'accès à la personne (semaines d'avant le changement).
create or replace function private.attached(p_person uuid, p_site smallint) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_site is not null and exists (
    select 1 from public.people p
    where p.id = p_person
      and (p.home_site = p_site or p.second_site = p_site or (p.site_from is not null and p.prev_home_site = p_site)))
$$;

create or replace function private.attached_any(p_person uuid, p_sites smallint[]) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.people p
                 where p.id = p_person
                   and (p.home_site = any (p_sites) or p.second_site = any (p_sites)
                        or (p.site_from is not null and p.prev_home_site = any (p_sites))))
$$;

create policy people_read_prev_site on public.people for select to authenticated
  using (site_from is not null and prev_home_site = any (private.my_sites()));

-- Pas de service après la fin de contrat.
create function private.block_after_end() returns trigger
language plpgsql security definer set search_path = '' as $$
declare fin date;
begin
  select end_date into fin from public.people where id = new.person_id;
  if fin is not null and new.day > fin then
    raise exception 'Contrat terminé le % : pas de service après cette date.', to_char(fin, 'DD/MM/YYYY') using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger shifts_block_after_end before insert or update on public.shifts
  for each row execute function private.block_after_end();

-- Changer de point de vente à partir d'une semaine (droits habituels sur la fiche).
create function public.change_home_site(p_person uuid, p_site smallint, p_from date)
returns void
language plpgsql set search_path = '' as $$
declare cur_home smallint; cur_second smallint; ok boolean;
begin
  select true, home_site, second_site into ok, cur_home, cur_second from public.people where id = p_person;
  if ok is null then raise exception 'Action non autorisée' using errcode = '42501'; end if;
  if cur_home is not distinct from p_site then return; end if;
  update public.people
     set prev_home_site = cur_home,
         home_site = p_site,
         site_from = private.week_of(p_from),
         second_site = case when cur_second = p_site then null else cur_second end
   where id = p_person;
  if not found then raise exception 'Action non autorisée' using errcode = '42501'; end if;
end $$;
revoke all on function public.change_home_site(uuid, smallint, date) from public, anon;
grant execute on function public.change_home_site(uuid, smallint, date) to authenticated;
