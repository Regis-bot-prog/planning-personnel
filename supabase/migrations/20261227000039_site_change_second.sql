-- Changement de point de vente daté, second point de vente compris : une personne d'un
-- seul point de vente peut passer sur deux autres à partir d'une semaine (Régis, 27/12/2026).
alter table public.people add column prev_second_site smallint references public.sites (id);
grant select (prev_second_site) on public.people to authenticated;

create or replace function private.attached(p_person uuid, p_site smallint) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_site is not null and exists (
    select 1 from public.people p
    where p.id = p_person
      and (p.home_site = p_site or p.second_site = p_site
           or (p.site_from is not null and (p.prev_home_site = p_site or p.prev_second_site = p_site))))
$$;

create or replace function private.attached_any(p_person uuid, p_sites smallint[]) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.people p
                 where p.id = p_person
                   and (p.home_site = any (p_sites) or p.second_site = any (p_sites)
                        or (p.site_from is not null and (p.prev_home_site = any (p_sites) or p.prev_second_site = any (p_sites)))))
$$;

drop policy people_read_prev_site on public.people;
create policy people_read_prev_site on public.people for select to authenticated
  using (site_from is not null and (prev_home_site = any (private.my_sites()) or prev_second_site = any (private.my_sites())));

drop function public.change_home_site(uuid, smallint, date);
create function public.change_home_site(p_person uuid, p_site smallint, p_second smallint, p_from date)
returns void
language plpgsql set search_path = '' as $$
declare cur_home smallint; cur_second smallint; ok boolean;
begin
  select true, home_site, second_site into ok, cur_home, cur_second from public.people where id = p_person;
  if ok is null then raise exception 'Action non autorisée' using errcode = '42501'; end if;
  if cur_home is not distinct from p_site and cur_second is not distinct from p_second then return; end if;
  update public.people
     set prev_home_site = cur_home,
         prev_second_site = cur_second,
         home_site = p_site,
         second_site = case when p_second = p_site then null else p_second end,
         site_from = private.week_of(p_from)
   where id = p_person;
  if not found then raise exception 'Action non autorisée' using errcode = '42501'; end if;
end $$;
revoke all on function public.change_home_site(uuid, smallint, smallint, date) from public, anon;
grant execute on function public.change_home_site(uuid, smallint, smallint, date) to authenticated;
